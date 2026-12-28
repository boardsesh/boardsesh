import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import { PostHogMaskView } from 'posthog-react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import type { HoldMap, Point } from '@boardsesh/active-holds';
import { storyColors as colors } from '../story-player/story-palette';

type Dot = { holdId: number; x: number; y: number };
export function nearestHold(dots: readonly Dot[], [x, y]: Point, radius: number) {
  let id: number | undefined;
  for (const dot of dots) {
    const distance = Math.hypot(dot.x - x, dot.y - y);
    if (distance < radius) {
      radius = distance;
      id = dot.holdId;
    }
  }
  return id;
}

// One path for the unselected dots. Some boards have over 700 positions.
export function HoldDots({
  dots,
  selected,
  scale,
  highlight,
}: {
  dots: readonly Dot[];
  selected: readonly number[];
  scale: number;
  highlight?: number;
}) {
  const path = useMemo(() => dots.map(({ x, y }) => 'M' + x + ' ' + y + 'h0.01').join(' '), [dots]);
  const picks = new Set(selected);
  return (
    <>
      <Path d={path} stroke={colors.label} strokeWidth={2.7 * scale} strokeLinecap="round" fill="none" opacity={0.74} />
      {dots
        .filter((dot) => picks.has(dot.holdId))
        .map(({ holdId, x, y }) => (
          <Circle
            key={holdId}
            cx={x}
            cy={y}
            r={(highlight === holdId ? 8 : 6) * scale}
            stroke={highlight === undefined || highlight === holdId ? colors.accent : colors.label}
            strokeWidth={2.5 * scale}
            fill={highlight === holdId ? colors.accent : 'none'}
          />
        ))}
    </>
  );
}

export function HoldReferenceMap({
  geometry,
  picks,
  highlight,
  onPick,
}: {
  geometry: HoldMap;
  picks: readonly number[];
  highlight?: number;
  onPick?: (id: number) => void;
}) {
  const { t } = useTranslation('video');
  const [width, setWidth] = useState(0);
  const { boardWidth, boardHeight, holdTargets } = geometry;
  const dots = useMemo(() => holdTargets.map(({ id, cx, cy }) => ({ holdId: id, x: cx, y: cy })), [holdTargets]);
  const padding = boardWidth * 0.05;
  const viewWidth = boardWidth + 2 * padding;
  const viewHeight = boardHeight + 2 * padding;
  const aspectRatio = viewWidth / viewHeight;
  const scale = viewWidth / (width || viewWidth);
  return (
    <View style={[styles.container, { maxWidth: Math.min(600, (onPick ? 480 : 170) * aspectRatio) }]}>
      <PostHogMaskView style={{ aspectRatio }}>
        <Pressable
          accessibilityRole={onPick ? 'button' : 'image'}
          accessibilityLabel={t('lights.mapLabel')}
          testID="light-reference"
          style={StyleSheet.absoluteFill}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          onPress={
            onPick
              ? ({ nativeEvent: { locationX, locationY } }) => {
                  if (!width) {
                    return;
                  }
                  const id = nearestHold(dots, [locationX * scale - padding, locationY * scale - padding], 22 * scale);
                  if (id !== undefined) {
                    onPick(id);
                  }
                }
              : undefined
          }
        >
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Svg width="100%" height="100%" viewBox={[-padding, -padding, viewWidth, viewHeight].join(' ')}>
              <HoldDots dots={dots} selected={picks} scale={scale} highlight={highlight} />
            </Svg>
          </View>
        </Pressable>
      </PostHogMaskView>
    </View>
  );
}
const styles = StyleSheet.create({
  container: { width: '100%', alignSelf: 'center', backgroundColor: colors.card },
});
