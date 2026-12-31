import type { BoardName } from '@boardsesh/shared-schema';
import { memo, type ComponentProps, type ComponentType } from 'react';
import { PixelRatio, StyleSheet, View } from 'react-native';
import { useTheme } from '../providers/theme-provider';
import { borderRadius, spacing } from '../theme/tokens';
import { artCardRenderWidth } from './climb-list-thumbnail-metrics';
import type { ClimbListThumbnail } from './ClimbListThumbnail';
import { PressableSurface } from './PressableSurface';
import { ProfileGradePill } from './profile/ProfileGradePill';
import { Text } from './Text';

/** The board art component. Defaults to the app's list thumbnail; stories pass their fixture wrapper. */
export type ClimbArtThumbnail = ComponentType<ComponentProps<typeof ClimbListThumbnail>>;

export type ClimbArtSize = { width: number; height: number };

// Portrait, close to a board's own aspect, wide enough for the holds to read.
export const CLIMB_ART = { width: 148, height: 188 } as const;

/** The art size for a card of this width, at the shelf's aspect. */
export function climbArtForWidth(width: number): ClimbArtSize {
  return { width, height: Math.round((width * CLIMB_ART.height) / CLIMB_ART.width) };
}

export type ClimbArtCardProps = {
  name: string;
  /** What the thumbnail recycles by. Name the angle or side too when one climb can have two cards. */
  artKey: string;
  frames: string;
  /** Null for a board this app cannot draw: the art is a plain fill then. */
  boardName: BoardName | null;
  layoutId: number | null;
  sizeId: number;
  setIds: string;
  mirrored: boolean;
  gradeLabel: string | null;
  /** The chip's fill, when the grade shown is not the climb's own label. */
  gradeColor?: string;
  /** Beside the grade, on its line: short, such as "40°". Anything longer goes in `detail`. */
  meta?: string;
  /** Text of its own under the grade. It wraps and is never cut. */
  detail?: string;
  /** The room kept for `detail`, also on a card without one, so a shelf's cards stay level. */
  detailHeight?: number;
  accessibilityLabel: string;
  onPress: () => void;
  Thumbnail: ClimbArtThumbnail;
  art?: ClimbArtSize;
  testID?: string;
};

/** One climb as an album-art card: board art, name and grade. Nothing is drawn over the art. */
export const ClimbArtCard = memo(function ClimbArtCard({
  name,
  artKey,
  frames,
  boardName,
  layoutId,
  sizeId,
  setIds,
  mirrored,
  gradeLabel,
  gradeColor,
  meta,
  detail,
  detailHeight = 0,
  accessibilityLabel,
  onPress,
  Thumbnail,
  art = CLIMB_ART,
  testID,
}: ClimbArtCardProps) {
  const { systemColors } = useTheme();
  return (
    <PressableSurface
      onPress={onPress}
      feedback="opacity"
      accessibilityLabel={accessibilityLabel}
      style={{ width: art.width }}
      testID={testID}
    >
      {/* Boards are of every shape: one frame for all of them, so a shelf's art starts and ends level. */}
      <View style={[styles.art, art, { backgroundColor: systemColors.tertiaryFill }]}>
        {boardName && layoutId !== null ? (
          <Thumbnail
            climbUuid={artKey}
            frames={frames}
            boardName={boardName}
            layoutId={layoutId}
            sizeId={sizeId}
            setIds={setIds}
            mirrored={mirrored}
            size={art}
            renderWidth={artCardRenderWidth(art.width, PixelRatio.get())}
          />
        ) : null}
      </View>
      <Text variant="subheadline" emphasized numberOfLines={1} maxFontSizeMultiplier={1.5} style={styles.name}>
        {name}
      </Text>
      <View style={styles.metaRow}>
        {gradeLabel ? <ProfileGradePill grade={gradeLabel} color={gradeColor} /> : null}
        {meta ? (
          <Text variant="footnote" tone="secondary" numberOfLines={1} maxFontSizeMultiplier={1.5} style={styles.meta}>
            {meta}
          </Text>
        ) : null}
      </View>
      {detail || detailHeight > 0 ? (
        <View style={[styles.detail, { minHeight: detailHeight }]}>
          {detail ? (
            <Text variant="caption1" tone="secondary" maxFontSizeMultiplier={1.5}>
              {detail}
            </Text>
          ) : null}
        </View>
      ) : null}
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  art: { borderRadius: borderRadius.md, overflow: 'hidden' },
  name: { marginTop: spacing[2] },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], marginTop: 2 },
  meta: { flexShrink: 1 },
  detail: { marginTop: 2 },
});
