import { Image } from 'expo-image';
import { PostHogMaskView } from 'posthog-react-native';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View, type GestureResponderEvent } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { MOONBOARD_GRID } from '@boardsesh/board-config';
import { automaticHolds, detect, holdName, type Point, type Scan } from '@boardsesh/active-holds';
import type { VideoGridFrame } from '../../lib/which-climb/video-grid-frame';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Stepper } from '../Stepper';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';

type Props = { firstRow: number; frame: VideoGridFrame; rows: 12 | 18; children: (ids: number[]) => ReactNode };
type Alignment = { anchors: Point[]; top: number; bottom: number };

function scan(frame: VideoGridFrame, { anchors, top, bottom }: Alignment, rows: 12 | 18, firstRow: number) {
  if (anchors.length !== 4) {
    return undefined;
  }
  try {
    // Extrapolation below the four taps can see row 1, which has no holds
    // on Mini 2020 even when the camera shows that part of the wall.
    return detect(frame, anchors, rows, top, bottom).filter(
      (cell) => cell.holdId > (firstRow - 1) * MOONBOARD_GRID.numColumns,
    );
  } catch {
    return null;
  }
}

function nearest(cells: Scan[], [x, y]: Point, radius: number) {
  let closest: Scan | undefined;
  for (const cell of cells) {
    const distance = Math.hypot(cell.x - x, cell.y - y);
    if (distance < radius) {
      radius = distance;
      closest = cell;
    }
  }
  return closest;
}

export function LightGrid({ frame, rows, firstRow, children }: Props) {
  const { t } = useTranslation('video');
  const [alignment, setAlignment] = useState<Alignment>({ anchors: [], top: rows, bottom: firstRow });
  const { anchors, top, bottom } = alignment;
  const [edits, setEdits] = useState<number[]>([]);
  const [manual, setManual] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const cells = useMemo(() => scan(frame, alignment, rows, firstRow), [frame, alignment, rows, firstRow]);
  const automatic = useMemo(() => (manual || !cells ? new Set<number>() : automaticHolds(cells)), [cells, manual]);
  const ids = useMemo(() => {
    const selected = new Set(automatic);
    for (const id of edits) {
      if (!selected.delete(id)) {
        selected.add(id);
      }
    }
    return [...selected].sort((left, right) => left - right);
  }, [automatic, edits]);
  const corners = ['A' + top, 'K' + top, 'K' + bottom, 'A' + bottom];
  const step = anchors.length;
  const change = (next: Partial<Alignment>) => {
    setEdits([]);
    setAlignment({ ...alignment, anchors: [], ...next });
  };
  const tap = ({ nativeEvent: { locationX, locationY } }: GestureResponderEvent) => {
    if (!size.width || !size.height || cells === null) {
      return;
    }
    const point: Point = [(locationX * frame.width) / size.width, (locationY * frame.height) / size.height];
    if (!cells) {
      change({ anchors: [...anchors, point] });
      return;
    }
    const cell = nearest(cells, point, (22 * frame.width) / size.width);
    if (cell) {
      setEdits((previous) => [...previous, cell.holdId]);
    }
  };
  const undo = () => {
    if (edits.length) {
      setEdits(edits.slice(0, -1));
    } else {
      change({ anchors: anchors.slice(0, -1) });
    }
  };
  function instruction() {
    if (cells === null) {
      return t('lights.invalid');
    }
    if (!cells) {
      return t('lights.tap', { hold: corners[step], step: step + 1 });
    }
    if (manual) {
      return t('lights.manualHint');
    }
    return automatic.size ? t('lights.review') : t('lights.missing');
  }
  const scale = frame.width / (size.width || frame.width);
  const aspectRatio = frame.width / frame.height;
  return (
    <>
      <Text variant="headline" accessibilityLiveRegion="polite">
        {instruction()}
      </Text>
      {/* Constrain width outside the aspect-ratio box. Yoga computes height
        before clamping maxWidth, which otherwise crops portrait frames. */}
      <View style={[styles.mask, { maxWidth: Math.min(600, 520 * aspectRatio) }]}>
        <PostHogMaskView style={{ aspectRatio }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('lights.gridLabel')}
            testID="light-grid"
            onLayout={({
              nativeEvent: {
                layout: { width, height },
              },
            }) => setSize({ width, height })}
            onPress={tap}
            style={StyleSheet.absoluteFill}
          >
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
              <Image
                source={frame.still}
                style={StyleSheet.absoluteFill}
                contentFit="contain"
                cachePolicy="none"
                accessible={false}
              />
              <Svg width="100%" height="100%" viewBox={`0 0 ${frame.width} ${frame.height}`} preserveAspectRatio="none">
                {cells
                  ? cells.map(({ holdId, x, y }) => {
                      const selected = ids.includes(holdId);
                      return (
                        <Circle
                          key={holdId}
                          cx={x}
                          cy={y}
                          r={(selected ? 7 : 1.8) * scale}
                          stroke={selected ? colors.accent : colors.label}
                          strokeWidth={(selected ? 3 : 1) * scale}
                          fill={selected ? 'none' : colors.ground}
                        />
                      );
                    })
                  : anchors.map(([x, y], index) => (
                      <Circle
                        key={corners[index]}
                        cx={x}
                        cy={y}
                        r={7 * scale}
                        stroke={colors.accent}
                        strokeWidth={3 * scale}
                        fill="none"
                      />
                    ))}
              </Svg>
            </View>
          </Pressable>
        </PostHogMaskView>
      </View>
      {step ? (
        <View style={styles.actions}>
          <Button title={t('lights.undo')} variant="tonal" size="small" onPress={undo} />
          <Button title={t('lights.reset')} variant="text" size="small" onPress={() => change({})} />
        </View>
      ) : null}
      {cells ? (
        <>
          {ids.length ? (
            <Text variant="subheadline">{t('lights.chosen', { holds: ids.map(holdName).join(', ') })}</Text>
          ) : null}
          {ids.length >= 3 ? children(ids) : <Text color={colors.secondaryLabel}>{t('lights.fewer')}</Text>}
        </>
      ) : (
        <>
          <Text variant="subheadline" color={colors.secondaryLabel}>
            {manual ? t('lights.manualAlign') : t('lights.align')}
          </Text>
          <Stepper
            label={t('lights.top')}
            min={bottom + 1}
            max={rows}
            value={top}
            onChange={(next) => change({ top: next })}
          />
          <Stepper
            label={t('lights.bottom')}
            min={firstRow}
            max={top - 1}
            value={bottom}
            onChange={(next) => change({ bottom: next })}
          />
        </>
      )}
      <Button
        variant="tonal"
        title={manual ? t('lights.automatic') : t('lights.manual')}
        onPress={() => {
          setManual(!manual);
          change({});
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  mask: { width: '100%', alignSelf: 'center', backgroundColor: colors.card },
  actions: { flexDirection: 'row', justifyContent: 'center', gap: spacing[3], flexWrap: 'wrap' },
});
