import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { gradientBackground } from '../../../lib/gradient-background';
import { projectLightColors } from '../../../theme/colors';
import { iosSystemColors } from '../../../theme/ios-colors';
import { cardCorners, spacing } from '../../../theme/tokens';
import { CoverPlate } from '../../playlist/CoverPlate';
import { PressableSurface } from '../../PressableSurface';
import { ProfileGradePill } from '../../profile/ProfileGradePill';
import { Text } from '../../Text';
import { CARD_TEXT_MAX_SCALE, useCardAspect, useCardRender, useCardTextScale } from './home-card-climb';
import { useCardPress, type HomeCardProps } from './home-card-props';
import { ProjectGlow } from './ProjectGlow';

const HEIGHT = 136;
const ART_WIDTH = 104;
const TEXT_WIDTH = 164;
/** The text column stops widening here, so the whole card still fits a small phone. */
const TEXT_WIDTH_MAX_SCALE = 1.3;
/** The darkening behind the board, past the board's own box. */
const DUSK_SIZE = 1.3;

const { dusk } = projectLightColors;
const DUSK = gradientBackground(
  `radial-gradient(ellipse closest-side, ${dusk.centre} 0%, ${dusk.middle} 40%, ${dusk.outer} 75%, ${dusk.edge} 100%)`,
);

/** Back to your projects: the climb in its own light, with the tries that went in and when the last one was. */
export const ProjectCard = memo(function ProjectCard({
  climb,
  grade,
  tries,
  lastTried,
  isOpenable,
  accessibilityLabel,
  testID,
  Thumbnail,
  ...place
}: HomeCardProps & {
  grade: string | null;
  tries: string;
  lastTried: string;
  /** Without the climb's board there is no layout to open it on: the card names it and is not a button. */
  isOpenable: boolean;
}) {
  const scale = useCardTextScale();
  const width = ART_WIDTH + Math.round(TEXT_WIDTH * Math.min(TEXT_WIDTH_MAX_SCALE, scale));
  // The name's two lines and the two under it grow; the padding doesn't.
  const height = Math.max(HEIGHT, Math.round(spacing[3] * 2 + spacing[2] + 80 * scale));
  const render = useCardRender(climb);
  const aspect = useCardAspect(render);
  const plate = useMemo(() => {
    const boardWidth = Math.min(ART_WIDTH, height * aspect);
    const boardHeight = boardWidth / aspect;
    return {
      left: (ART_WIDTH - boardWidth) / 2,
      top: (height - boardHeight) / 2,
      width: boardWidth,
      height: boardHeight,
    };
  }, [aspect, height]);
  const duskStyle = useMemo(
    () => [
      styles.dusk,
      {
        left: plate.left - (plate.width * (DUSK_SIZE - 1)) / 2,
        top: plate.top - (plate.height * (DUSK_SIZE - 1)) / 2,
        width: plate.width * DUSK_SIZE,
        height: plate.height * DUSK_SIZE,
      },
      DUSK,
    ],
    [plate],
  );
  const handlePress = useCardPress(place);
  const cardStyle = useMemo(() => [styles.card, { width, height }], [width, height]);
  const content = (
    <>
      {render ? (
        <>
          <ProjectGlow render={render} width={width} height={height} />
          <View pointerEvents="none" style={duskStyle} />
          <CoverPlate render={render} plate={plate} loadSprayWall Thumbnail={Thumbnail} />
        </>
      ) : null}
      <View style={styles.text}>
        <Text
          variant="headline"
          emphasized
          color={iosSystemColors.white}
          numberOfLines={2}
          maxFontSizeMultiplier={CARD_TEXT_MAX_SCALE}
        >
          {climb.name}
        </Text>
        <View style={styles.foot}>
          <View style={styles.facts}>
            <Text
              variant="footnote"
              color={iosSystemColors.white}
              numberOfLines={1}
              maxFontSizeMultiplier={CARD_TEXT_MAX_SCALE}
            >
              {tries}
            </Text>
            <Text
              variant="footnote"
              color={iosSystemColors.white}
              numberOfLines={1}
              maxFontSizeMultiplier={CARD_TEXT_MAX_SCALE}
            >
              {lastTried}
            </Text>
          </View>
          {grade ? <ProfileGradePill grade={grade} /> : null}
        </View>
      </View>
    </>
  );
  return isOpenable ? (
    <PressableSurface
      onPress={handlePress}
      feedback="opacity"
      accessibilityLabel={accessibilityLabel}
      style={cardStyle}
      testID={testID}
    >
      {content}
    </PressableSurface>
  ) : (
    <View accessible accessibilityLabel={accessibilityLabel} style={cardStyle} testID={testID}>
      {content}
    </View>
  );
});

const styles = StyleSheet.create({
  card: { ...cardCorners, overflow: 'hidden', backgroundColor: projectLightColors.ground },
  dusk: { position: 'absolute' },
  text: { flex: 1, marginLeft: ART_WIDTH, padding: spacing[3], justifyContent: 'space-between' },
  foot: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing[2] },
  facts: { flex: 1, minWidth: 0 },
});
