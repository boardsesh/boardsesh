import { toBoardName } from '@boardsesh/board-config';
import type { ProfileTopSend } from '@boardsesh/profile-stats';
import { memo, useCallback, type ComponentProps, type ComponentType } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import type { ClimbListThumbnail } from '../ClimbListThumbnail';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { ProfileGradePill } from './ProfileGradePill';
import { useProfileFormat } from './use-profile-format';

/**
 * A top send plus what its board art needs and `ProfileTopSend` does not carry: the climb's
 * frames string and the board's size and set ids. The backend joins these for the few shelf
 * entries (the same join that supplies `climbName`).
 */
export type TopSendCardItem = ProfileTopSend & {
  frames: string;
  sizeId: number;
  setIds: string;
};

/** The board art component. Defaults to the app's list thumbnail; stories pass their fixture wrapper. */
export type TopSendThumbnail = ComponentType<ComponentProps<typeof ClimbListThumbnail>>;

// Portrait, close to a board's own aspect, wide enough for the holds to read.
export const TOP_SEND_ART = { width: 148, height: 188 } as const;

/** The art size for a card of this width, at the shelf's aspect. */
export function topSendArtForWidth(width: number): { width: number; height: number } {
  return { width, height: Math.round((width * TOP_SEND_ART.height) / TOP_SEND_ART.width) };
}

export type TopSendCardProps = {
  item: TopSendCardItem;
  onOpen: (item: TopSendCardItem) => void;
  Thumbnail: TopSendThumbnail;
  /** The art's size; the shelf's fixed card by default, a grid cell's width on the Top sends screen. */
  art?: { width: number; height: number };
};

/** One climb and angle: board art, name, grade and where and when. Nothing is drawn over the art. */
export const TopSendCard = memo(function TopSendCard({
  item,
  onOpen,
  Thumbnail,
  art = TOP_SEND_ART,
}: TopSendCardProps) {
  const { systemColors } = useTheme();
  const { t, grade, shortDate } = useProfileFormat();
  const boardName = toBoardName(item.boardType);
  const gradeLabel = grade({ difficulty: item.difficulty, boardType: item.boardType });
  const name = item.climbName ?? t('mobile.profileSummary.topSends.untitled');
  const meta = t('mobile.profileSummary.topSends.meta', { angle: item.angle, date: shortDate(item.date) });
  const handlePress = useCallback(() => onOpen(item), [onOpen, item]);
  return (
    <PressableSurface
      onPress={handlePress}
      feedback="opacity"
      accessibilityLabel={t('mobile.profileSummary.topSends.cardA11y', { name, grade: gradeLabel ?? '', meta })}
      style={{ width: art.width }}
    >
      <View style={{ width: art.width, height: art.height }}>
        {boardName && item.layoutId !== null ? (
          <Thumbnail
            climbUuid={`${item.climbUuid}-${item.angle}`}
            frames={item.frames}
            boardName={boardName}
            layoutId={item.layoutId}
            sizeId={item.sizeId}
            setIds={item.setIds}
            mirrored={item.isMirror}
            size={art}
          />
        ) : (
          <View style={[{ width: art.width, height: art.height }, { backgroundColor: systemColors.tertiaryFill }]} />
        )}
      </View>
      <Text variant="subheadline" emphasized numberOfLines={1} maxFontSizeMultiplier={1.5} style={styles.name}>
        {name}
      </Text>
      <View style={styles.metaRow}>
        {gradeLabel ? <ProfileGradePill grade={gradeLabel} /> : null}
        <Text variant="footnote" tone="secondary" numberOfLines={1} maxFontSizeMultiplier={1.5} style={styles.meta}>
          {meta}
        </Text>
      </View>
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  name: { marginTop: spacing[2] },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], marginTop: 2 },
  meta: { flexShrink: 1 },
});
