import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type ReactNode, type RefObject } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { SharedValue } from 'react-native-reanimated';
import { PostHogMaskView } from 'posthog-react-native';
import { compareMoveLinedUp } from '@boardsesh/analytics';
import type { LinedUpMove, Side, Timeline } from '@boardsesh/video-compare';
import { track } from '../../lib/analytics';
import { announceQueued } from '../../lib/announce-queued';
import { hapticSelection } from '../../lib/haptics';
import type { Comparison, ComparisonChange, CompareMode, VideoCrop } from '../../lib/video-compare/comparison';
import { ChromeIconButton } from '../ChromeIconButton';
import { SegmentedControl } from '../SegmentedControl';
import { SheetTopBar } from '../SheetTopBar';
import type { Opening } from './compare-deck';
import { CompareControls } from './CompareControls';
import { CompareNames } from './CompareNames';
import { CompareNotice } from './CompareNotice';
import { CompareStage } from './CompareStage';
import { CompareStatus } from './CompareStatus';
import { compareStyles } from './compare-styles';
import { LineUpActions } from './LineUpActions';
import { LineUpHint } from './LineUpHint';
import { LineUpScrubber } from './LineUpScrubber';
import { LineUpStrips } from './LineUpStrips';
import { useTryStills, type TryStills } from './try-stills';
import { useClashWords } from './use-clash-words';
import { useLineUp } from './use-line-up';
import { useSyncedPlayers } from './use-synced-players';

const NO_CLASHES: readonly number[] = [];

export type CompareBodyProps = {
  /** The screen's own top bar. Lining up puts its own in that place. */
  bar: ReactNode;
  comparison: Comparison;
  /** Where each video is on this phone now. */
  sources: Record<Side, string>;
  names: Record<Side, string>;
  onChange: (change: ComparisonChange) => void;
};

/** What is on screen, for making a video of it. */
export type ShownPair = {
  timeline: Timeline;
  moves: readonly LinedUpMove[];
  pause: () => void;
  /** A picture of each try, read before: asking for them opens nothing. */
  stills?: () => Promise<TryStills> | undefined;
};

type CompareTogetherProps = CompareBodyProps & {
  /** How strongly the ghost shows, 0 to 1. */
  fade: SharedValue<number>;
  /** Kept up to date with the clock that these videos really have. */
  shown: RefObject<ShownPair | null>;
  /** Where to start, and where the climber was once this is gone. */
  place: RefObject<Opening>;
  /** This phone can't play both. */
  onFailed: () => void;
  /** The system took the videos away. Mount this again to go on from there. */
  onLost: (at: Opening) => void;
  /** Set for two videos that were only just picked, until the step has opened. */
  opensLiningUp: RefObject<boolean>;
};

/** Both videos at once: side by side or as a ghost. */
export function CompareTogether({
  bar,
  comparison,
  sources,
  names,
  place,
  onChange,
  onFailed,
  onLost,
  opensLiningUp,
  fade,
  shown,
}: CompareTogetherProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { mode, moves, videos } = comparison;
  const [opening] = useState(() => place.current);
  const synced = useSyncedPlayers(sources, { a: videos.a.seconds, b: videos.b.seconds }, moves, opening, videos);
  const { deck, players, ghost, failed, lost, ready, view } = synced;
  const { timeline, moves: usable } = synced;
  const stills = useTryStills(players, videos, ready);
  useLayoutEffect(() => {
    shown.current = { timeline, moves: usable, pause: deck.pause, stills };
  }, [shown, timeline, usable, deck, stills]);
  // A layout effect, because the deck forgets where it was in an ordinary one.
  useLayoutEffect(
    () => () => {
      place.current = deck.place;
    },
    [deck, place],
  );
  const keepMoves = useCallback((next: LinedUpMove[]) => onChange({ moves: next }), [onChange]);
  const keepLinedUp = useCallback(
    (next: LinedUpMove[]) => {
      const linedUp = compareMoveLinedUp({ mode, moves: next.length });
      track(linedUp.name, linedUp.properties);
      keepMoves(next);
    },
    [mode, keepMoves],
  );
  // The button that had the focus closes with the step.
  const finished = useCallback(
    (count: number) => announceQueued(count === 0 ? t('lineUp.atStart') : t('lineUp.onMoves', { count })),
    [t],
  );
  const { lineUp, open } = useLineUp(synced, { onLinedUp: keepLinedUp, onMoves: keepMoves, onFinish: finished });
  const clash = useClashWords(lineUp?.keep ? lineUp.clashes : NO_CLASHES);
  useEffect(() => {
    if (ready && opensLiningUp.current) {
      opensLiningUp.current = false;
      open();
    }
  }, [ready, open, opensLiningUp]);
  useEffect(() => {
    if (failed) {
      onFailed();
    }
  }, [failed, onFailed]);
  useEffect(() => {
    if (lost) {
      onLost(lost);
    }
  }, [lost, onLost]);

  const modes = useMemo(
    () => [
      { key: 'split' as const, label: t('compare.split') },
      { key: 'ghost' as const, label: t('compare.ghost') },
    ],
    [t],
  );
  const chooseMode = useCallback((next: CompareMode) => onChange({ mode: next }), [onChange]);
  const crop = useCallback(
    (side: Side, next: VideoCrop) => onChange({ videos: { [side]: { ...videos[side], crop: next } } }),
    [onChange, videos],
  );

  // The stage keeps its place between the two, so its videos never reload.
  return (
    <>
      {lineUp ? (
        <SheetTopBar
          title={t('lineUp.title')}
          leading={{ kind: 'close', onPress: lineUp.close, accessibilityHint: t('lineUp.closeHint') }}
          // The control of the page outside would take its height from the videos.
          trailingAccessory={
            <ChromeIconButton
              icon={mode === 'split' ? 'ghost' : 'compare'}
              role="action"
              onPress={() => {
                hapticSelection();
                chooseMode(mode === 'split' ? 'ghost' : 'split');
              }}
              accessibilityLabel={mode === 'split' ? t('lineUp.toGhost') : t('lineUp.toSplit')}
            />
          }
          trailing={{
            label: common('actions.done'),
            kind: 'confirm',
            prominent: true,
            onPress: lineUp.finish,
            // Done lines up what is on screen as well.
            accessibilityHint: clash ?? undefined,
          }}
        />
      ) : (
        bar
      )}
      {lineUp ? (
        <LineUpHint
          mode={mode}
          isFirst={lineUp.moves.length === 0}
          clashes={lineUp.clashes}
          done={lineUp.done}
          undo={lineUp.undo}
        />
      ) : (
        <View style={compareStyles.choice}>
          <SegmentedControl
            options={modes}
            selectedKey={mode}
            onSelect={chooseMode}
            accessibilityLabel={t('compare.layout')}
          />
        </View>
      )}
      {/* Session recordings copy the screen, and masking images leaves videos in the picture. */}
      <PostHogMaskView style={styles.stage}>
        <CompareStage
          mode={mode}
          players={players}
          videos={videos}
          names={names}
          ghost={ghost}
          fade={fade}
          onCrop={crop}
          onPlace={lineUp?.onPlace ?? null}
        />
        {ready ? null : <CompareNotice failed={failed} loading={t('compare.loading')} />}
      </PostHogMaskView>
      {lineUp ? (
        <>
          <LineUpStrips
            players={players}
            videos={videos}
            names={names}
            seconds={synced.seconds}
            at={lineUp.at}
            moves={lineUp.moves}
            clashes={lineUp.clashes}
            isBusy={lineUp.isHeld || lineUp.isPlaying}
            onStrip={lineUp.onStrip}
            seek={lineUp.seek}
            goToMove={lineUp.goToMove}
            onHold={lineUp.onHold}
          />
          <LineUpScrubber lineUp={lineUp} />
          <LineUpActions {...lineUp} />
        </>
      ) : (
        <>
          <CompareNames mode={mode} names={names} waiting={view.waiting} fade={fade} />
          <CompareStatus
            mode={mode}
            moves={synced.moves}
            mirrored={videos.b.flipped}
            dot={view.dot}
            ready={ready}
            onLineUp={open}
            onMoves={keepMoves}
          />
          <CompareControls {...synced} onRateChange={(rate) => onChange({ rate })} />
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({ stage: { flex: 1 } });
