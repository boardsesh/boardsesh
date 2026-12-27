import { memo, type ReactElement } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { textFontScale } from '../../theme/dynamic-type';
import { textStyles } from '../../theme/typography';
import { ArtRow } from '../ArtRow';
import { ASCENT_STATUS_ICON } from '../ascent-status-icon';
import { isLargeText } from '../attempts/review-metrics';
import { useClimbName } from '../attempts/use-climb-name';
import { Icon } from '../Icon';
import { StatusPill } from '../StatusPill';
import { Text } from '../Text';
import { formatClock } from '../video-compare/format-clock';
import type { SortedVideo } from './your-video';

export type VideoRowProps = {
  video: SortedVideo;
  /** How it stands with iCloud, or null for one that is on the phone. */
  cloud: string | null;
  /** On a page about one climb the name is above the list, so the row starts with how it went. */
  hasClimb: boolean;
  /** Null while nothing is being selected. */
  isSelected: boolean | null;
  /** Both keep their identity, as `video` does while its clip is the same, so a row only draws again for its own. */
  stillOf: (video: SortedVideo) => ReactElement | null;
  gradeOf: (video: SortedVideo) => ReactElement | null;
  onOpen: (id: string) => void;
  /** Starts Select with this one, and puts it in or out after that. */
  onSelect: (id: string) => void;
};

/** One video: what it is, and at most one word about its state. A tap plays it and a long press selects it. */
export const VideoRow = memo(function VideoRow({
  video,
  cloud,
  hasClimb,
  isSelected,
  stillOf,
  gradeOf,
  onOpen,
  onSelect,
}: VideoRowProps) {
  const { t } = useTranslation('video');
  const nameOf = useClimbName();
  const { fontScale } = useWindowDimensions();
  const { systemColors, brandColors, selection } = useTheme();
  const { id, climb, isMirror, outcome, when, seconds, state, canFind } = video;
  const isSend = outcome === 'send';
  const isSelecting = isSelected !== null;
  const went = isSend ? t('bulk.ascent') : t('bulk.attempt');
  const angle = climb.angle === null ? null : t('compare.angle', { angle: climb.angle });
  const isLarge = isLargeText(fontScale);
  // With large text the details wrap. The space before a dot does not break, so no line starts with one.
  const words = (parts: readonly (string | false | null | undefined)[]) =>
    parts.filter(Boolean).join(isLarge ? '\u00a0· ' : ' · ');
  // The glyph sits beside the first of those lines, not between two of them.
  const firstLine = isLarge
    ? { height: textStyles.subheadline.lineHeight * textFontScale('subheadline', fontScale, Platform.OS) }
    : null;
  const onWall = [went, angle, isMirror && t('attempts.mirror')];
  const where = {
    posted: null,
    missing: canFind && !isSelecting ? t('yours.canFind') : t('attempts.missing'),
    cloud: t('attempts.cloud'),
  };
  const isPosted = state === 'posted';
  // While they select there is no news about its download, only that it isn't here.
  const inCloud = cloud && (isSelecting || isPosted ? t('cloud.inCloud') : cloud);
  // Beside the pill there is no room for those words: a cloud says it, and the angle and length stay.
  const isCloudGlyph = isPosted && !!inCloud;
  const length = [formatClock(seconds), isCloudGlyph ? null : ((state && where[state]) ?? inCloud)];
  const title = hasClimb ? nameOf(climb.name) : words(onWall);
  const line = hasClimb ? words([...onWall, ...length]) : words([when, ...length]);
  const mark = (
    <Icon
      name={isSelected ? 'checkmark.circle.fill' : 'circle'}
      size={24}
      color={isSelected ? selection.checkmark : systemColors.tertiaryLabel}
    />
  );
  return (
    <ArtRow
      art={<View style={styles.still}>{stillOf(video)}</View>}
      artSize="regular"
      title={title}
      status={hasClimb ? (gradeOf(video) ?? undefined) : undefined}
      // With large text the grade goes under a name that needs the width, and the name gets two lines.
      keepsStatusOnLine={!isLarge}
      subtitle={
        <View style={styles.line} testID="your-video-line">
          <View style={[styles.went, isLarge && styles.top]}>
            <View style={[styles.glyph, firstLine]}>
              <Icon
                name={isSend ? ASCENT_STATUS_ICON.send : ASCENT_STATUS_ICON.attempt}
                size={15}
                weight="semibold"
                color={isSend ? brandColors.success : systemColors.secondaryLabel}
              />
            </View>
            <Text variant="subheadline" numeric color={systemColors.secondaryLabel} style={styles.words}>
              {line}
            </Text>
          </View>
          {isPosted ? (
            <View style={styles.tags}>
              <StatusPill label={t('attempts.shared')} />
              {isCloudGlyph ? (
                <View accessibilityLabel={inCloud} collapsable={false}>
                  <Icon name="offline.pending" size={15} color={systemColors.secondaryLabel} />
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      }
      accessory={isSelecting ? mark : undefined}
      selected={isSelected === true}
      onPress={() => (isSelecting ? onSelect(id) : onOpen(id))}
      onLongPress={isSelecting ? undefined : () => onSelect(id)}
      longPressAccessibilityLabel={t('attempts.select', { label: words([title, when]) })}
      testID="your-video"
    />
  );
});

const styles = StyleSheet.create({
  still: { width: 44, height: 56 },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6, rowGap: 2 },
  /** Only the pill and the cloud go to a line of their own. The glyph stays with its words. */
  went: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%', flexShrink: 1 },
  top: { alignItems: 'flex-start' },
  glyph: { justifyContent: 'center' },
  tags: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  words: { flexShrink: 1 },
});
