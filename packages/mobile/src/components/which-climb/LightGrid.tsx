import { holdName, lightSearch, type LightSignal } from '@boardsesh/active-holds';
import { buildHoldFilterOptions } from '@boardsesh/climb-filters';
import type { HoldsFilter } from '@boardsesh/shared-schema';
import { PostHogMaskView } from 'posthog-react-native';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { hapticSelection } from '../../lib/haptics';
import { useHoldColorOverrides } from '../../lib/hold-color-overrides';
import { fitFrame, type LineUp } from '../../lib/which-climb/board-line-up';
import type { LitHoldTarget } from '../../lib/which-climb/lit-targets';
import { frameLights } from '../../lib/which-climb/frame-lights';
import { supportsMoonFrame } from '../../lib/which-climb/moon-frame';
import type { VideoGridFrame } from '../../lib/which-climb/video-grid-frame';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { ReadableColumn } from '../ReadableColumn';
import { storyColors as colors } from '../story-player/story-palette';
import { Text } from '../Text';
import { BoardOverVideo } from './holds/BoardOverVideo';
import { GridStill } from './holds/GridStill';
import { FrameTitleContext, useFrameTitle } from './frame-title-context';
import { useScreenshotAction, TitleResults } from './FrameTitles';
import { markLayers } from './holds/mark-layers';

type Props = {
  target: LitHoldTarget;
  allowPair?: boolean;
  manualDirection?: boolean;
  /** No scan on a bare map, including sparse walls without four distinct holds. */
  scan?: { lineUp: LineUp; frame: VideoGridFrame };
  suggestions?: (cells: readonly LightSignal[]) => ReactNode;
  children: (ids: number[], evidence?: LightSignal[]) => ReactNode;
};

const ignore = () => {};

function rectangle(width: number, height: number): LineUp['board'] {
  return [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ];
}

/** Edit a separate set of local picks so a prediction never starts a server-side count or changes manual filters. */
export function LightGrid({ target, scan, allowPair, children, suggestions, manualDirection }: Props) {
  const { t } = useTranslation('video');
  const { bottom } = useSafeAreaInsets();
  const { overrides } = useHoldColorOverrides();
  const {
    board,
    geometry: { holdTargets, boardWidth, boardHeight },
  } = target;
  const { frame, lineUp } = scan ?? {};
  const frameHeight = frame ? frame.height / frame.width : boardHeight / boardWidth;
  const aligned = useMemo(
    () => lineUp ?? { board: rectangle(boardWidth, boardHeight), frame: rectangle(1, frameHeight) },
    [lineUp, boardWidth, boardHeight, frameHeight],
  );
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const measure = useCallback(({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    setStage({ width: layout.width, height: layout.height });
  }, []);
  const fit = useMemo(() => fitFrame(stage.width, stage.height, frameHeight), [stage, frameHeight]);
  const [dim, setDim] = useState(false);
  const [edits, setEdits] = useState<{ id: number; add: boolean; allowPair: boolean }[]>([]);
  // A late history refresh must not add or remove lights underneath manual picks.
  const usePair = edits[0]?.allowPair ?? !!allowPair;
  const cells = useMemo(() => {
    if (!frame || !lineUp) {
      return [];
    }
    try {
      return frameLights(frame, target, lineUp);
    } catch {
      return null;
    }
  }, [frame, target, lineUp]);
  const { selected: automatic, evidence } = useMemo(
    () => lightSearch(cells ?? [], dim, usePair),
    [cells, dim, usePair],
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
  const edit = useCallback(
    (id: number) => {
      hapticSelection();
      setEdits((previous) => [...previous, { id, add: !ids.includes(id), allowPair: usePair }]);
    },
    [ids, usePair],
  );
  const layers = useMemo(() => {
    const marks: HoldsFilter = {};
    for (const id of ids) {
      marks[id] = { ANY: 'include' };
    }
    return markLayers(holdTargets, marks, buildHoldFilterOptions(board.config.boardName, overrides));
  }, [ids, holdTargets, board.config.boardName, overrides]);

  const caption = useFrameTitle();
  const screenshot = useScreenshotAction();
  const searchPair = allowPair && ids.length === 2 && !edits.length;
  const searchLights = ids.length >= 3 || searchPair;
  const autoTitle = !edits.length && !dim && !(manualDirection && searchLights);
  const searchFrame = scan && cells && !ids.length && !edits.length && !dim && supportsMoonFrame(target) && suggestions;
  const instruction = () => {
    if (!frame) {
      return t('lights.manualHint');
    }
    if (cells === null) {
      return t('lights.invalid');
    }
    return automatic.size || ids.length ? t('lights.review') : t('lights.missing');
  };
  return (
    <ReadableColumn style={styles.body}>
      <PostHogMaskView style={styles.stage}>
        <View style={styles.body} testID="light-grid" onLayout={measure}>
          {fit.scale > 0 && (
            <BoardOverVideo
              fit={fit}
              step="mark"
              frameHeight={frameHeight}
              holds={holdTargets}
              layers={layers}
              lineUp={aligned}
              onHold={edit}
              onLineUp={ignore}
              onSpot={ignore}
              label={frame ? t('holds.stage', { board: board.name }) : t('lights.mapLabel')}
            >
              {frame && <GridStill frame={frame} fit={fit} />}
            </BoardOverVideo>
          )}
        </View>
      </PostHogMaskView>
      <ScrollView style={styles.body} contentContainerStyle={[styles.content, { paddingBottom: bottom + spacing[4] }]}>
        <Text variant="footnote" color={colors.secondaryLabel} accessibilityLiveRegion="polite">
          {instruction()}
        </Text>
        <View style={styles.actions}>
          {autoTitle && screenshot && (
            <Button
              title={screenshot.label}
              disabled={screenshot.busy}
              onPress={screenshot.onPress}
              variant="tonal"
              size="small"
            />
          )}
          {frame && cells && (
            <Button
              title={dim ? t('lights.normal') : t('lights.dim')}
              variant="tonal"
              size="small"
              onPress={() => setDim(!dim)}
            />
          )}
          {edits.length > 0 && (
            <Button
              title={t('lights.undo')}
              variant="tonal"
              size="small"
              onPress={() => setEdits((previous) => previous.slice(0, -1))}
            />
          )}
        </View>
        {ids.length > 0 && (
          <Text variant="footnote" color={colors.secondaryLabel}>
            {t('lights.chosen', { holds: ids.map((id) => (target.rows ? holdName(id) : '#' + id)).join(', ') })}
          </Text>
        )}
        <FrameTitleContext.Provider value={autoTitle ? caption : null}>
          {searchLights
            ? children(ids, edits.length ? undefined : evidence)
            : ids.length > 0 && <Text>{t('lights.fewer')}</Text>}
          {searchFrame && searchFrame(cells)}
          {!searchLights && !searchFrame && <TitleResults />}
        </FrameTitleContext.Provider>
      </ScrollView>
    </ReadableColumn>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1 },
  stage: { flex: 1.2, backgroundColor: colors.card },
  content: { gap: spacing[2], paddingHorizontal: spacing[4], paddingTop: spacing[2] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
});
