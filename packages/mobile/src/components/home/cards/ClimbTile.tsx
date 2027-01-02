import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { cardCorners, spacing } from '../../../theme/tokens';
import { PressableSurface } from '../../PressableSurface';
import { ProfileGradePill } from '../../profile/ProfileGradePill';
import { Text } from '../../Text';
import { ClimbBoard, useBoardSize } from './ClimbBoard';
import { CARD_TEXT_MAX_SCALE, useCardTextScale } from './home-card-climb';
import { useCardPress, type HomeCardProps } from './home-card-props';

const TILE = { width: 212, height: 64 };

/** New: a board flush in a tile, as on Jump back in's quick tiles, with its name and grade beside it. */
export const ClimbTile = memo(function ClimbTile({
  climb,
  grade,
  gradeColor,
  angle,
  accessibilityLabel,
  testID,
  Thumbnail,
  ...place
}: HomeCardProps & {
  grade: string | null;
  gradeColor?: string;
  /** Only when the grade is from another angle than the climber's board. */
  angle: string | null;
}) {
  const { systemColors } = useTheme();
  const scale = useCardTextScale();
  const height = Math.round(TILE.height * scale);
  const board = useBoardSize(climb, height);
  const tileStyle = useMemo(
    () => [
      styles.tile,
      { width: Math.round(TILE.width * scale), height, backgroundColor: systemColors.secondaryBackground },
    ],
    [scale, height, systemColors.secondaryBackground],
  );
  return (
    <PressableSurface
      onPress={useCardPress(place)}
      feedback="opacity"
      accessibilityLabel={accessibilityLabel}
      style={tileStyle}
      testID={testID}
    >
      <ClimbBoard climb={climb} size={board} cornerRadius={0} Thumbnail={Thumbnail} />
      <View style={styles.text}>
        <Text variant="footnote" emphasized numberOfLines={2} maxFontSizeMultiplier={CARD_TEXT_MAX_SCALE}>
          {climb.name}
        </Text>
        {grade ? (
          <View style={styles.line}>
            <ProfileGradePill grade={grade} color={gradeColor} />
            {angle ? (
              <Text variant="caption1" tone="secondary" maxFontSizeMultiplier={CARD_TEXT_MAX_SCALE}>
                {angle}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  tile: { ...cardCorners, overflow: 'hidden', flexDirection: 'row' },
  text: { flex: 1, minWidth: 0, paddingHorizontal: spacing[2], justifyContent: 'center', gap: 2 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
