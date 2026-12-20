import { memo, useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Text } from '../Text';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { hapticLight } from '../../lib/haptics';
import { PlaylistPreviewSquare } from './PlaylistPreviewSquare';

const THUMB_SIZE = 44;

export type PlaylistListRowProps = {
  /** Identifies the row to its parent so a single stable handler can serve every row. */
  uuid: string;
  name: string;
  /** Nullable on some board configs — coerced to 0 so the count never renders "NaN". */
  climbCount?: number | null;
  color?: string;
  icon?: string;
  /** Index into the preview's fallback colour palette. */
  index?: number;
  /**
   * Replaces the climb-count line, e.g. the community byline "Marco - 12 climbs".
   * Omitted, the row shows the count alone.
   */
  meta?: string;
  /**
   * The playlist's grade band, already formatted ("V3–V5"). Drawn as a pill
   * before the chevron and read out after the byline. Omitted, no pill.
   */
  gradeLabel?: string | null;
  /**
   * The board the playlist is for ("Tension 2 Mirror"), drawn under the name
   * when it differs from the board the list is scoped to. Omitted, no line.
   */
  boardLabel?: string | null;
  /**
   * Called with this row's `uuid`. Passing the uuid back (rather than a
   * per-row closure) lets the parent supply one stable callback for the whole
   * list, so `React.memo` here actually prevents re-renders on page appends.
   */
  onPressUuid: (uuid: string) => void;
};

/**
 * A scannable vertical playlist row for the "My Playlists" list: a small
 * preview thumbnail, the name, its climb count, and a disclosure chevron. Unlike
 * the generic `ListRow` (32px leading), this sizes the thumbnail to read clearly
 * in a dense alphabetical list.
 *
 * Memoised so that draining the rest of the library (each page append grows the
 * list) doesn't re-render every already-mounted row. The separator lives in the
 * list's `ItemSeparatorComponent`, keeping every prop here primitive + stable.
 */
export const PlaylistListRow = memo(function PlaylistListRow({
  uuid,
  name,
  climbCount,
  color,
  icon,
  index = 0,
  meta,
  gradeLabel,
  boardLabel,
  onPressUuid,
}: PlaylistListRowProps) {
  const { t } = useTranslation('playlists');
  const { systemColors, brandColors } = useTheme();

  const metaLabel = meta ?? t('detail.climbCount', { count: climbCount ?? 0 });

  const handlePress = useCallback(() => {
    hapticLight();
    onPressUuid(uuid);
  }, [onPressUuid, uuid]);

  return (
    <PressableSurface
      onPress={handlePress}
      feedback="opacity"
      opacityTo={0.7}
      accessibilityRole="button"
      accessibilityLabel={[
        name,
        boardLabel,
        metaLabel,
        gradeLabel ? t('library.gradeBand', { band: gradeLabel }) : null,
      ]
        .filter(Boolean)
        .join(', ')}
    >
      <View style={styles.row}>
        <PlaylistPreviewSquare color={color} icon={icon} index={index} size={THUMB_SIZE} />
        <View style={styles.info}>
          <Text emphasized variant="body" numberOfLines={1}>
            {name}
          </Text>
          {boardLabel ? (
            <Text variant="footnote" numberOfLines={1} color={brandColors.primary}>
              {boardLabel}
            </Text>
          ) : null}
          <Text tone="secondary" variant="subheadline" numberOfLines={1}>
            {metaLabel}
          </Text>
        </View>
        {gradeLabel ? (
          <View style={[styles.gradePill, { backgroundColor: systemColors.tertiaryFill }]}>
            <Text emphasized variant="caption1" numberOfLines={1}>
              {gradeLabel}
            </Text>
          </View>
        ) : null}
        <Icon name="chevron.right" size={14} color={systemColors.tertiaryLabel} />
      </View>
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
    minHeight: 60,
  },
  info: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  gradePill: {
    paddingHorizontal: spacing[2],
    paddingVertical: 2,
    borderRadius: spacing[2],
  },
});

/**
 * The hairline between rows. Lives here (next to the row that defines its inset)
 * so `all.tsx` can pass it straight to the list's `ItemSeparatorComponent`,
 * keeping the separator out of `renderItem` and its dependency list.
 */
export const PlaylistListRowSeparator = memo(function PlaylistListRowSeparator() {
  const { systemColors } = useTheme();
  return <View style={[separatorStyles.separator, { backgroundColor: systemColors.separator }]} />;
});

const separatorStyles = StyleSheet.create({
  separator: {
    height: StyleSheet.hairlineWidth,
    marginStart: spacing[4] + THUMB_SIZE + spacing[3],
  },
});
