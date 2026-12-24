import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type ReactNode, type RefObject } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSharedValue } from 'react-native-reanimated';
import { PostHogMaskView } from 'posthog-react-native';
import { compareMoveLinedUp } from '@boardsesh/analytics';
import type { LinedUpMove, Side } from '@boardsesh/video-compare';
import { track } from '../../lib/analytics';
import { announceQueued } from '../../lib/announce-queued';
import type { Comparison, ComparisonChange, CompareMode, VideoCrop } from '../../lib/video-compare/comparison';
import { SegmentedControl } from '../SegmentedControl';
import { SheetTopBar } from '../SheetTopBar';
import type { Opening } from './compare-deck';
import { CompareControls } from './CompareControls';
import { CompareNames } from './CompareNames';
import { CompareNotice } from './CompareNotice';
import { CompareStage } from './CompareStage';
import { CompareStatus } from './CompareStatus';
import { compareStyles } from './compare-styles';
import { LineUpHint } from './LineUpHint';
import { LineUpStrips } from './LineUpStrips';
import { useLineUp } from './use-line-up';
import { useSyncedPlayers } from './use-synced-players';

const HALF = 0.5;

export type CompareBodyProps = {
  /** The screen's own top bar. Lining up puts Cancel and Save in its place. */
  bar: ReactNode;
  comparison: Comparison;
  /** Where each video is on this phone now. */
  sources: Record<Side, string>;
  names: Record<Side, string>;
  onChange: (change: ComparisonChange) => void;
};

type CompareTogetherProps = CompareBodyProps & {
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
}: CompareTogetherProps) {
  const { t } = useTranslation('video');
  const { mode, moves, other, videos } = comparison;
  const [opening] = useState(() => place.current);
  const synced = useSyncedPlayers(sources, { a: videos.a.seconds, b: videos.b.seconds }, moves, opening);
  const { deck, players, ghost, failed, lost, ready, view } = synced;
  // A layout effect, because the deck forgets where it was in an ordinary one.
  useLayoutEffect(
    () => () => {
      place.current = { at: deck.playhead, rate: deck.rate };
    },
    [deck, place],
  );
  const fade = useSharedValue(HALF);
  const keepMoves = useCallback((next: LinedUpMove[]) => onChange({ moves: next }), [onChange]);
  const keepLinedUp = useCallback(
    (next: LinedUpMove[]) => {
      const linedUp = compareMoveLinedUp({ mode, moves: next.length });
      track(linedUp.name, linedUp.properties);
      keepMoves(next);
      // The button that had the focus closes with the step.
      announceQueued(t('lineUp.onMoves', { count: next.length }));
    },
    [mode, keepMoves, t],
  );
  const { lineUp, open } = useLineUp(synced, keepLinedUp);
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

  const clash = lineUp?.clash;
  const problem = () => {
    if (!clash) {
      return null;
    }
    const { number, reason } = clash;
    return reason === 'close' ? t('lineUp.tooClose', { number }) : t('lineUp.wrongOrder', { number });
  };
  const cannotSave = problem();

  // The stage keeps its place between the two, so its videos never reload.
  return (
    <>
      {lineUp ? (
        <SheetTopBar
          title={lineUp.changing === null ? t('lineUp.title') : t('lineUp.titleChange', { number: lineUp.changing })}
          leading={{ kind: 'cancel', onPress: lineUp.cancel }}
          trailing={{
            label: t('lineUp.save'),
            kind: 'confirm',
            prominent: true,
            disabled: cannotSave !== null,
            accessibilityHint: cannotSave ?? undefined,
            onPress: lineUp.save,
          }}
        />
      ) : (
        bar
      )}
      {lineUp ? (
        <LineUpHint mode={mode} problem={cannotSave} />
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
        <LineUpStrips
          players={players}
          videos={videos}
          names={names}
          seconds={synced.seconds}
          at={lineUp.draft.at}
          onSeek={lineUp.seek}
        />
      ) : (
        <>
          <CompareNames
            mode={mode}
            names={names}
            waiting={view.waiting}
            fade={fade}
            fadeLabel={other.kind === 'climber' ? t('compare.fadeYours') : t('compare.fade', { name: names.a })}
          />
          <CompareStatus
            mode={mode}
            moves={synced.moves}
            mirrored={videos.b.flipped}
            dot={view.dot}
            ready={ready}
            onLineUp={open}
            onMoves={keepMoves}
          />
          <CompareControls {...synced} />
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({ stage: { flex: 1 } });
