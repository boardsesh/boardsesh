import { Image } from 'expo-image';
import { PostHogMaskView } from 'posthog-react-native';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View, type GestureResponderEvent } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { MOONBOARD_GRID } from '@boardsesh/board-config';
import { automaticHolds, detect, detectMapped, holdName, type HoldMap, type Point } from '@boardsesh/active-holds';
import type { LightGuide } from '../../lib/which-climb/light-guide';
import type { VideoGridFrame } from '../../lib/which-climb/video-grid-frame';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Stepper } from '../Stepper';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { HoldDots, HoldReferenceMap, nearestHold } from './HoldReferenceMap';

type Props = { frame: VideoGridFrame; children: (ids: number[]) => ReactNode } & (
  | { rows: 12 | 18; firstRow: number; allowedIds?: ReadonlySet<number>; geometry?: never; guide?: never }
  | { geometry: HoldMap; guide: LightGuide; rows?: never; firstRow?: never; allowedIds?: never }
);
type Alignment = { anchors: Point[]; top: number; bottom: number };

const noReferences: number[] = [];

export function LightGrid({ frame, rows, firstRow, allowedIds, geometry, guide, children }: Props) {
  const { t } = useTranslation('video');
  const [alignment, setAlignment] = useState<Alignment>({ anchors: [], top: rows ?? 0, bottom: firstRow ?? 0 });
  const { anchors, top, bottom } = alignment;
  const [edits, setEdits] = useState<{ id: number; add: boolean }[]>([]);
  const defaults = guide?.references ?? noReferences;
  const manualOnly = !!geometry && geometry.holdTargets.length < 4;
  const [manual, setManual] = useState(() => !!geometry && !defaults.length);
  const [dim, setDim] = useState(false);
  const [custom, setCustom] = useState<number[]>();
  const references = custom ?? defaults;
  const choosing = !!geometry && !manual && references.length < 4;
  // A small or irregular spray wall may have no usable quadrilateral. Leave a
  // direct map picker available even when video calibration is impossible.
  const direct = manual && !!geometry;
  const [size, setSize] = useState({ width: 0, height: 0 });
  const cells = useMemo(() => {
    if (anchors.length !== 4 || direct) {
      return undefined;
    }
    try {
      if (geometry) {
        return detectMapped(frame, anchors, geometry, references, guide.lighting);
      }
      // Extrapolation below the four taps can see the empty Mini 2020 row.
      return detect(frame, anchors, rows, top, bottom).filter(
        ({ holdId }) => holdId > (firstRow - 1) * MOONBOARD_GRID.numColumns && (!allowedIds || allowedIds.has(holdId)),
      );
    } catch {
      return null;
    }
  }, [anchors, direct, geometry, frame, references, guide, rows, top, bottom, firstRow, allowedIds]);
  const automatic = useMemo(
    () => (manual || !cells ? new Set<number>() : automaticHolds(cells, dim ? 0.35 : undefined)),
    [cells, manual, dim],
  );
  const ids = useMemo(() => {
    const selected = new Set(automatic);
    for (const { id, add } of edits) {
      if (add) {
        selected.add(id);
      } else {
        selected.delete(id);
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
  const edit = (id: number) => setEdits((previous) => [...previous, { id, add: !ids.includes(id) }]);
  const tap = ({ nativeEvent: { locationX, locationY } }: GestureResponderEvent) => {
    if (!size.width || !size.height || cells === null || direct || choosing) {
      return;
    }
    const point: Point = [(locationX * frame.width) / size.width, (locationY * frame.height) / size.height];
    if (!cells) {
      change({ anchors: [...anchors, point] });
      return;
    }
    const id = nearestHold(cells, point, (22 * frame.width) / size.width);
    if (id !== undefined) {
      edit(id);
    }
  };
  const undo = () => {
    if (edits.length) {
      setEdits(edits.slice(0, -1));
    } else if (step) {
      change({ anchors: anchors.slice(0, -1) });
    } else {
      setCustom(custom?.slice(0, -1));
    }
  };
  function tapHint() {
    switch (guide?.tap) {
      case 'centre':
        return t('lights.mapCentre');
      case 'below':
        return t('lights.mapBelow');
      case 'inset':
        return t('lights.mapInset');
      default:
        return t('lights.mapPoints');
    }
  }
  function instruction() {
    if (cells === null) {
      return t('lights.invalid');
    }
    if (choosing) {
      return t('lights.mapPick');
    }
    if (direct) {
      return t('lights.manualHint');
    }
    if (!cells) {
      return geometry
        ? t('lights.mapTap', { step: step + 1 })
        : t('lights.tap', { hold: corners[step], step: step + 1 });
    }
    if (manual) {
      return t('lights.manualHint');
    }
    return automatic.size ? t('lights.review') : t('lights.missing');
  }
  const scale = frame.width / (size.width || frame.width);
  const aspectRatio = frame.width / frame.height;
  const reviewing = !!cells || direct;
  const activeVideo = !direct && !choosing;
  return (
    <>
      <Text variant="headline" accessibilityLiveRegion="polite">
        {instruction()}
      </Text>
      {geometry && !cells && !direct ? (
        <>
          <HoldReferenceMap
            geometry={geometry}
            picks={references}
            highlight={choosing ? undefined : references[step]}
            onPick={
              choosing
                ? (id) => {
                    if (!references.includes(id)) {
                      setCustom([...references, id]);
                    }
                  }
                : undefined
            }
          />
          {!choosing && <Text color={colors.secondaryLabel}>{tapHint()}</Text>}
        </>
      ) : null}
      {/* Constrain width outside the aspect-ratio box to avoid cropping portrait frames. */}
      <View style={[styles.mask, { maxWidth: Math.min(600, (activeVideo ? 520 : 200) * aspectRatio) }]}>
        <PostHogMaskView style={{ aspectRatio }}>
          <Pressable
            accessibilityRole={activeVideo ? 'button' : 'image'}
            accessibilityLabel={t('lights.gridLabel')}
            testID="light-grid"
            onLayout={({
              nativeEvent: {
                layout: { width, height },
              },
            }) => setSize({ width, height })}
            onPress={activeVideo ? tap : undefined}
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
                {cells ? (
                  <HoldDots dots={cells} selected={ids} scale={scale} />
                ) : (
                  anchors.map(([x, y], index) => (
                    <Circle
                      key={geometry ? 'anchor-' + index : corners[index]}
                      cx={x}
                      cy={y}
                      r={7 * scale}
                      stroke={colors.accent}
                      strokeWidth={3 * scale}
                      fill="none"
                    />
                  ))
                )}
              </Svg>
            </View>
          </Pressable>
        </PostHogMaskView>
      </View>
      {direct && <HoldReferenceMap geometry={geometry} picks={ids} onPick={edit} />}
      <View style={styles.actions}>
        {step || custom?.length || edits.length ? (
          <Button title={t('lights.undo')} variant="tonal" size="small" onPress={undo} />
        ) : null}
        {step || custom || edits.length ? (
          <Button
            title={t('lights.reset')}
            variant="text"
            size="small"
            onPress={() => {
              setCustom(undefined);
              change({});
            }}
          />
        ) : null}
        {geometry && !direct && !choosing && (
          <Button
            title={t('lights.mapEdit')}
            variant="tonal"
            size="small"
            onPress={() => {
              setCustom([]);
              change({});
            }}
          />
        )}
        {cells && !manual ? (
          <Button
            title={dim ? t('lights.normal') : t('lights.dim')}
            variant="tonal"
            size="small"
            onPress={() => setDim(!dim)}
          />
        ) : null}
      </View>
      {reviewing && (
        <>
          {ids.length ? (
            <Text variant="subheadline">
              {t('lights.chosen', { holds: ids.map((id) => (geometry ? '#' + id : holdName(id))).join(', ') })}
            </Text>
          ) : null}
          {ids.length >= 3 ? children(ids) : <Text color={colors.secondaryLabel}>{t('lights.fewer')}</Text>}
        </>
      )}
      {!reviewing && geometry && !choosing && <Text color={colors.secondaryLabel}>{t('lights.cornerMap')}</Text>}
      {!reviewing && !geometry && (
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
      {!manualOnly && (
        <Button
          variant="tonal"
          title={manual ? t('lights.automatic') : t('lights.manual')}
          onPress={() => {
            setManual(!manual);
            setCustom(undefined);
            change({});
          }}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  mask: { width: '100%', alignSelf: 'center', backgroundColor: colors.card },
  actions: { flexDirection: 'row', justifyContent: 'center', gap: spacing[3], flexWrap: 'wrap' },
});
