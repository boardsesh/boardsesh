import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { BackHandler, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { CheckVideo } from '../../lib/attempts/check-questions/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { ClimbOfRecordings } from '../attempts/ClimbOfRecordings';
import { ReviewTurns } from '../attempts/ReviewTurns';
import type { Check, CheckDetour as Detour } from './use-check';

type Props = {
  archive: Archive;
  check: Check;
  detour: Detour;
  videos: ReadonlyMap<string, CheckVideo>;
  focused: boolean;
};

/** The climb picker, or the video on its way into parts. Both are the ones of the rest of the app. */
export function CheckDetour({ archive, check, detour, videos, focused }: Props) {
  const { t } = useTranslation('video');
  const { top } = useSafeAreaInsets();
  const { context, leaveDetour } = check;
  const { clipId, card } = detour;
  const found = useMemo(
    () => (clipId === undefined ? card.videoIds : [clipId]).flatMap((id) => videos.get(id) ?? []),
    [card.videoIds, clipId, videos],
  );
  const hasParts = useRef(false);
  const isGone = !found.length;
  useEffect(() => {
    // Deleted meanwhile, or the run knows its climb by now.
    if (isGone) {
      leaveDetour();
    }
  }, [isGone, leaveDetour]);
  const leave = () => (hasParts.current ? check.splitDone() : leaveDetour());
  const latestLeave = useRef(leave);
  latestLeave.current = leave;
  // The climb picker has a back of its own.
  const isSplitInFront = detour.is === 'split' && focused;
  useEffect(() => {
    if (!isSplitInFront) {
      return undefined;
    }
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      latestLeave.current();
      return true;
    });
    return () => listener.remove();
  }, [isSplitInFront]);
  if (isGone) {
    return null;
  }
  const [{ id, reading, previousClimb, turns }] = found;
  if (detour.is === 'climbs') {
    // The picker's bar has no room of its own for the status bar; the split page has.
    return (
      <View style={[styles.fill, { paddingTop: top }]}>
        <ClimbOfRecordings
          title={t('check.whichClimb.question', { count: found.length })}
          archive={archive}
          chosen={found.map((video) => video.reading)}
          match={context.matches.get(id)}
          logs={context.logs}
          recent={context.recent}
          previous={previousClimb}
          isMatching={false}
          isFocused={focused}
          isBusy={false}
          notice={null}
          onLeave={leaveDetour}
          onChoose={check.pickClimb}
        />
      </View>
    );
  }
  return (
    <ReviewTurns
      archive={archive}
      clip={reading.clip}
      suggestions={turns}
      focused={focused}
      back={leave}
      onAdded={(part) => {
        hasParts.current = true;
        check.partAdded(part.id);
      }}
      onReview={leave}
    />
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
