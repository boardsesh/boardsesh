import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { buildHoldFilterOptions, countFilteredHolds } from '@boardsesh/climb-filters';
import type { HoldFilterMode, HoldFilterType } from '@boardsesh/shared-schema';
import { useIsOffline } from '../../../hooks/use-is-offline';
import { getCreateBoardHolds, parseSetIdsParam } from '../../../lib/create-board-holds';
import { useSearchClimbsCount } from '../../../lib/graphql/hooks';
import { hapticSelection } from '../../../lib/haptics';
import { useHoldColorOverrides } from '../../../lib/hold-color-overrides';
import { useSprayWallToken } from '../../../lib/spray/use-spray-wall-token';
import { isLinedUp, NOT_LINED_UP, type LineUp } from '../../../lib/which-climb/board-line-up';
import { boardSearch } from '../../../lib/which-climb/board-search';
import { lightGuide } from '../../../lib/which-climb/light-guide';
import type { LitHoldTarget } from '../../../lib/which-climb/lit-targets';
import { boardsWithHolds, needsSignal, type MarkedHolds } from '../../../lib/which-climb/marked-holds';
import type { SearchedBoard } from '../../../lib/which-climb/searched-boards';
import { spacing } from '../../../theme/tokens';
import { AppMenu } from '../../AppMenu';
import { HoldFilterPicker } from '../../search/HoldFilterPicker';
import { SegmentedControl } from '../../SegmentedControl';
import { SheetTopBar } from '../../SheetTopBar';
import { storyColors } from '../../story-player/story-palette';
import { Text } from '../../Text';
import { TextAction } from '../../TextAction';
import { StageSays } from '../../video-player/StageSays';
import type { StageNotice } from '../../video-player/WatchStage';
import type { HoldSteps } from '../use-hold-search';
import { useScreenshotAction, TitleResults } from '../FrameTitles';
import type { HoldStep } from './BoardOverVideo';
import { CornerGuide } from './CornerGuide';
import { markLayers, toggleMark } from './mark-layers';
import { useAutoGrid } from './use-auto-grid';
import { useLineUp } from './use-line-up';
import { VideoWithHolds } from './VideoWithHolds';

/** Upright, for a video that nobody knows the shape of. */
const USUAL_SHAPE = 16 / 9;

/** The video to look at. `uri` is null for as long as there is a `notice` to show instead. */
export type HoldsVideo = {
  uri: string | null;
  notice: StageNotice | null;
  width: number;
  height: number;
  seconds: number;
  onBroke: () => void;
};

function useBoardHolds({ config }: SearchedBoard, target?: LitHoldTarget) {
  const { boardName, layoutId, sizeId, setIds } = config;
  const sprayToken = useSprayWallToken(target ? null : boardName, layoutId);
  return useMemo(
    () => target?.geometry ?? getCreateBoardHolds({ boardName, layoutId, sizeId, setIds: parseSetIdsParam(setIds) }),
    // A Spraywall comes in later, and `sprayToken` changes when it does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [boardName, layoutId, sizeId, setIds, sprayToken, target],
  );
}

/** How many climbs have all of the marks, either way round. Null while nobody knows. */
function useClimbCount(draft: MarkedHolds, isOn: boolean) {
  const [asSaved, turned] = useMemo(() => boardsWithHolds(draft).map((board) => boardSearch(board, '', 0)), [draft]);
  const first = useSearchClimbsCount(asSaved, isOn);
  const second = useSearchClimbsCount(turned ?? asSaved, isOn && turned !== undefined);
  const answers = turned ? [first, second] : [first];
  // The last count stays there while the next one comes, and it is of other marks.
  const isKnown = isOn && answers.every(({ data, isPlaceholderData }) => data !== undefined && !isPlaceholderData);
  return isKnown ? answers.reduce((sum, { data }) => sum + (data ?? 0), 0) : null;
}

/**
 * Find a clear frame and place the selected board over it. The same editor can adjust a
 * proposed grid, line up a wall from scratch or mark holds on a wall with no lights.
 */
export function FindByHolds({
  boards,
  draft,
  onDraft,
  onBack,
  onShow,
  video,
  lights,
}: HoldSteps & { video: HoldsVideo }) {
  const { t } = useTranslation('video');
  const { bottom } = useSafeAreaInsets();
  const isOffline = useIsOffline();
  const { board, holds: marks } = draft;
  const { boardName } = board.config;
  const target = lights?.target;
  const drawn = useBoardHolds(board, target);
  const moment = useRef<{ uri: string | null; seconds: number } | null>(null);
  const onMoment = useCallback(
    (seconds: number) => {
      moment.current = { uri: video.uri, seconds };
    },
    [video.uri],
  );
  const tap = target ? lightGuide(board.config) : undefined;
  // A grid on the bolts would search between the point lights. A reset changes the spray map, too.
  const emitter = tap && tap !== 'centre' ? tap : '';
  const alignment = target?.rows === null && target.wall ? [target.wall.uuid, target.wall.version].join(':') : emitter;
  const markCount = countFilteredHolds(marks);
  const selection = useAutoGrid({ boardKey: board.key, alignment, lights, video, hasMarks: markCount > 0 });
  const { selected, searching, takeOver, freezeGrid } = selection;
  const screenshot = useScreenshotAction();
  // A resized thumbnail can round to a slightly different shape. Keep the editor's key stable on seek.
  const videoHeight = video.width > 0 && video.height > 0 ? video.height / video.width : USUAL_SHAPE;
  const frameHeight = selected ? selected.frame.height / selected.frame.width : videoHeight;
  const [chosenStep, setStep] = useState<HoldStep>();
  const [type, setType] = useState<HoldFilterType>('ANY');
  const [mode, setMode] = useState<HoldFilterMode>('include');

  const { accepted, onAccept } = lights ?? {};
  const onEdit = useCallback(
    (next: LineUp) => {
      takeOver();
      if (accepted) {
        onAccept?.(isLinedUp(next) ? next : null);
      }
    },
    [takeOver, accepted, onAccept],
  );
  const { onSpot, onLineUp, isRemembered, ...guide } = useLineUp(
    board,
    drawn,
    videoHeight,
    alignment,
    searching ? NOT_LINED_UP : (selected?.lineUp ?? accepted),
    onEdit,
  );
  const { lineUp } = guide;
  const canMark = isLinedUp(lineUp);
  const defaultStep = isRemembered || (accepted && markCount > 0) ? 'mark' : 'lineUp';
  const step = canMark ? (chosenStep ?? defaultStep) : 'lineUp';
  const { overrides } = useHoldColorOverrides();
  const layers = useMemo(
    () => (drawn ? markLayers(drawn.holdTargets, marks, buildHoldFilterOptions(boardName, overrides)) : []),
    [drawn, marks, boardName, overrides],
  );
  /** The phone would say that there are none. */
  const isOutOfReach = isOffline && needsSignal(marks);
  const count = useClimbCount(draft, markCount > 0 && !isOutOfReach);

  const onHold = useCallback(
    (holdId: number) => {
      takeOver();
      hapticSelection();
      onDraft({ board, holds: toggleMark(marks, holdId, type, mode) });
    },
    [board, marks, type, mode, onDraft, takeOver],
  );
  const pickBoard = (index: number) => {
    const next = boards[index];
    if (next && next.key !== board.key) {
      // Its holds have numbers of their own.
      onDraft({ board: next, holds: {} });
      setStep(undefined);
    }
  };

  const accept = () => {
    freezeGrid();
    if (selected && canMark) {
      onAccept?.(lineUp, selected.atSeconds);
    }
  };
  const chooseStep = (next: HoldStep) => {
    if (next === 'mark') {
      accept();
    }
    setStep(next);
  };

  const isMarking = step === 'mark';
  const steps = useMemo(
    () => [
      { key: 'lineUp' as const, label: t('holds.lineUp') },
      { key: 'mark' as const, label: t('holds.mark') },
    ],
    [t],
  );
  const words = () => {
    if (isOutOfReach || (isOffline && type !== 'ANY')) {
      return t('holds.offline');
    }
    if (markCount === 0) {
      return t('holds.markHint');
    }
    return count === 0 ? t('holds.none') : t('holds.marked', { count: markCount });
  };
  const showLabel = count === null ? t('holds.show') : t('holds.showCount', { number: count });
  return (
    <View style={styles.page}>
      <SheetTopBar
        title={t('holds.title')}
        leading={{
          kind: 'back',
          onPress: () => {
            takeOver();
            onBack();
          },
        }}
        trailing={
          isMarking
            ? {
                label: showLabel,
                kind: 'forward',
                prominent: true,
                onPress: () => onShow(draft, count),
                disabled: markCount === 0 || count === 0 || isOutOfReach,
                testID: 'holds-show',
              }
            : {
                label: t('holds.next'),
                kind: 'forward',
                onPress: () => chooseStep('mark'),
                disabled: !canMark,
                testID: 'holds-next',
              }
        }
      />
      <View style={styles.steps}>
        <View style={styles.grow}>
          <SegmentedControl
            options={steps}
            selectedKey={step}
            onSelect={chooseStep}
            disabledKeys={canMark ? undefined : NOT_YET}
            accessibilityLabel={t('holds.steps')}
          />
        </View>
        {boards.length > 1 ? (
          <AppMenu
            label={board.name}
            accessibilityLabel={t('holds.board', { board: board.name })}
            maxWidth={BOARD_WIDTH}
            actions={boards.map(({ key, name }) => ({ label: name, selected: key === board.key }))}
            onSelectIndex={pickBoard}
          />
        ) : null}
      </View>
      {video.uri !== null && drawn ? (
        <VideoWithHolds
          key={video.uri}
          uri={video.uri}
          seconds={video.seconds}
          onBroke={video.onBroke}
          onMoment={onMoment}
          selection={selection}
          step={step}
          frameHeight={frameHeight}
          holds={drawn.holdTargets}
          lineUp={lineUp}
          layers={layers}
          label={t('holds.stage', { board: board.name })}
          onSpot={onSpot}
          onLineUp={onLineUp}
          onHold={onHold}
        />
      ) : (
        <View style={styles.grow}>
          {video.notice ? <StageSays notice={video.notice} /> : <ActivityIndicator style={styles.grow} />}
        </View>
      )}
      {lights && video.uri !== null && (
        <>
          {!isMarking && !searching && <TitleResults />}
          <View style={styles.scan}>
            {canMark && video.seconds > 0 && (
              <TextAction
                label={t('lights.open')}
                testID="holds-scan"
                onPress={() => {
                  accept();
                  if (selected) {
                    lights.onScan(lineUp, selected.atSeconds, selected.frame);
                    return;
                  }
                  const at = moment.current?.uri === video.uri ? moment.current.seconds : 0;
                  lights.onScan(lineUp, at);
                }}
              />
            )}
            {!isMarking && !canMark && (
              <TextAction
                label={t('lights.manual')}
                onPress={() => {
                  freezeGrid();
                  lights.onScan(null, 0);
                }}
                testID="holds-map"
              />
            )}
            {!isMarking &&
              !searching &&
              screenshot &&
              (screenshot.busy ? (
                <Text accessibilityLiveRegion="polite">{screenshot.label}</Text>
              ) : (
                <TextAction label={screenshot.label} onPress={screenshot.onPress} testID="read-screenshot" />
              ))}
          </View>
        </>
      )}
      {isMarking ? (
        <>
          <Text
            variant="footnote"
            color={storyColors.secondaryLabel}
            style={styles.words}
            accessibilityLiveRegion="polite"
            testID="holds-words"
          >
            {words()}
          </Text>
          <HoldFilterPicker
            boardName={boardName}
            selectedType={type}
            onSelectType={setType}
            applyMode={mode}
            onApplyModeChange={setMode}
          />
        </>
      ) : (
        <View style={{ paddingBottom: bottom + spacing[2] }}>
          {searching && (
            <View style={styles.searching}>
              <ActivityIndicator color={storyColors.accent} />
              <Text variant="body" color={storyColors.label} accessibilityLiveRegion="polite">
                {t('lights.aligning')}
              </Text>
              <TextAction label={t('lights.byHand')} onPress={() => onLineUp(NOT_LINED_UP)} />
            </View>
          )}
          {!searching && drawn && video.uri !== null && <CornerGuide board={drawn} tap={tap} {...guide} />}
        </View>
      )}
    </View>
  );
}

const BOARD_WIDTH = 140;
/** Without the corners nobody knows which hold a tap is on. */
const NOT_YET: ReadonlySet<HoldStep> = new Set(['mark']);
const styles = StyleSheet.create({
  page: { flex: 1, gap: spacing[2] },
  scan: {
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: spacing[3],
  },
  searching: { alignItems: 'center', justifyContent: 'center', minHeight: 112, gap: spacing[2] },
  steps: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], paddingHorizontal: spacing[4] },
  grow: { flex: 1 },
  words: { textAlign: 'center', paddingHorizontal: spacing[4] },
});
