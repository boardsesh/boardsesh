import { useEffect, useRef, useState } from 'react';
import { FlatList, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import type { Attempt } from '../../lib/attempts/types';
import { useArchive } from '../../lib/attempts/use-archive';
import { shownRow, type ShownVideo } from '../../lib/climb-videos/shown-video';
import { keepPair } from '../../lib/video-compare/keep-pair';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { InlineSheetError } from '../InlineSheetError';
import { Text } from '../Text';
import { HostedVideoCard } from '../climb-videos/HostedVideoCard';
import { useHostedOnClimb } from '../climb-videos/use-hosted-on-climb';
import { openCompare } from './open-compare';
import { useCompareHosted } from './use-compare-hosted';
import { useCompareTriesOn } from './use-compare-tries-on';

// A library source has no picker file for Compare to take over.
const borrow = ({ id, startMs, endMs, width, height, bytes }: Attempt) => ({
  uri: '',
  attempt: { id, startMs },
  seconds: (endMs - startMs) / 1000,
  width,
  height,
  bytes,
});

const comparedClimb = ({ boardName, climbUuid, climbName, angle }: Attempt) => ({
  boardName,
  uuid: climbUuid,
  name: climbName,
  angle,
  difficulty: null,
});

export function AttemptCompare({ selected }: { selected: readonly Attempt[] }) {
  const archive = useArchive();
  const on = useCompareTriesOn();
  const [first, second] = selected;
  if (!archive || !on || !first || selected.length > 2) {
    return null;
  }
  if (!second) {
    return <AgainstBeta key={first.id} owner={archive.owner} attempt={first} />;
  }
  if (first.id === second.id || first.boardName !== second.boardName || first.climbUuid !== second.climbUuid) {
    return null;
  }
  return <Pair key={first.id + second.id} first={first} second={second} />;
}

function Pair({ first, second }: { first: Attempt; second: Attempt }) {
  const { t } = useTranslation('video');
  const archive = useArchive();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const here = useRef(false);
  const busy = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const open = async () => {
    if (!archive || busy.current) {
      return;
    }
    busy.current = true;
    setSaving(true);
    setFailed(false);
    try {
      const kept = await keepPair({
        owner: archive.owner,
        climb: comparedClimb(first),
        other: { kind: 'try' },
        picked: [borrow(first), borrow(second)],
        stillWanted: () => archive.current(),
      });
      if (kept && here.current && archive.current()) {
        openCompare(kept.comparison.id, kept.comparison.moves.length === 0);
      }
    } catch {
      setFailed(true);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  return (
    <>
      <Button title={t('offer.compare')} loading={saving} onPress={() => void open()} ignoreContainerSafeArea />
      <InlineSheetError message={t('offer.failed')} visible={failed} scope="compare" />
    </>
  );
}

/** Ask about hosted beta only after a tap. Nothing about the private attempt leaves the device. */
function AgainstBeta({ attempt, owner }: { attempt: Attempt; owner: string }) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const [show, setShow] = useState(false);
  const hosted = useHostedOnClimb(attempt.boardName, attempt.climbUuid, show);
  const { start, isGetting, cancel } = useCompareHosted(owner, useAuthGeneration(), 'logbook', openCompare);
  if (!hosted.canWatch) {
    return null;
  }
  if (isGetting) {
    return <Button title={common('actions.cancel')} onPress={cancel} variant="tonal" ignoreContainerSafeArea />;
  }
  const choices = hosted.rows
    .map(shownRow)
    .filter((video) => !video.isMine && video.stage.kind === 'live' && video.seconds && video.size);
  const open = ({ id, climber, seconds, size }: ShownVideo) => {
    if (seconds && size) {
      start({
        id,
        climb: comparedClimb(attempt),
        seconds,
        ...size,
        other: { kind: 'climber', name: climber?.displayName ?? null, reel: null, video: id },
        borrowed: borrow(attempt),
      });
    }
  };
  const hint = t('archiveCompare.beta');
  return (
    <>
      <Button
        title={show ? common('actions.cancel') : hint}
        variant="tonal"
        onPress={() => setShow(!show)}
        ignoreContainerSafeArea
      />
      {show ? (
        <FlatList
          horizontal
          contentContainerStyle={styles.choices}
          data={choices}
          keyExtractor={({ id }) => id}
          initialNumToRender={4}
          renderItem={({ item }) => (
            <HostedVideoCard
              video={item}
              on={{ page: 'climb', angle: attempt.angle }}
              onOpen={open}
              accessibilityHint={hint}
            />
          )}
          ListEmptyComponent={
            hosted.isError ? (
              <Button title={common('actions.retry')} variant="text" onPress={() => void hosted.refetch()} />
            ) : (
              <Text variant="footnote" accessibilityLiveRegion="polite">
                {hosted.isWaiting ? t('offer.getting') : t('archiveCompare.empty')}
              </Text>
            )
          }
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({ choices: { gap: spacing[3], paddingVertical: spacing[2] } });
