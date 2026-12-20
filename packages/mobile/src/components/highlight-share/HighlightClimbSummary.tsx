import { boardLayoutName, toBoardName } from '@boardsesh/board-config';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { HighlightRequest } from '../../hooks/use-highlight-share';
import type { ClimbHighlight } from '../../lib/climb-share-target';
import { spacing } from '../../theme/tokens';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { Text } from '../Text';

type Props = {
  target: ClimbHighlight;
  climb: NonNullable<HighlightRequest['climbSummary']>;
};

const thumbnailSize = { width: 38, height: 53 };

type ThumbnailProps = Props & { size: { width: number; height: number } };

export function HighlightBoardThumbnail({ target, climb, size }: ThumbnailProps) {
  const boardName = toBoardName(target.boardType);
  if (!boardName || !climb.frames) {
    return null;
  }
  return (
    <ClimbListThumbnail
      climbUuid={target.id}
      frames={climb.frames}
      boardName={boardName}
      layoutId={target.layoutId}
      sizeId={target.sizeId}
      setIds={target.setIds}
      mirrored={target.mirrored}
      size={size}
      cornerRadius={Math.round(size.width / 6)}
    />
  );
}

export function HighlightClimbSummary({ target, climb }: Props) {
  const { t } = useTranslation('climbs');
  const board = boardLayoutName(target.boardType, target.layoutId);
  return (
    <View accessible style={styles.row}>
      <HighlightBoardThumbnail target={target} climb={climb} size={thumbnailSize} />
      <View style={styles.details}>
        <Text variant="callout" emphasized numberOfLines={2}>
          {climb.name}
        </Text>
        <Text variant="subheadline" tone="secondary">
          {t('mobile.tick.boardAngleMeta', { board, angle: target.angle })}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  details: { flex: 1, gap: spacing[1] },
});
