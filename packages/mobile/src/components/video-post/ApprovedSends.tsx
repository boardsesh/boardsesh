import { useCallback, useState, type ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { AttemptStill } from '../attempts/AttemptStill';
import { PlaceOfSend } from './PlaceOfSend';
import { SendDetails, type SendDetail } from './SendDetails';
import { sendTarget } from './send-draft';
import type { PlaceToPost } from './use-place-to-post';
import type { SendsToPost } from './use-sends-to-post';

type ApprovedSendsProps = Pick<
  ComponentProps<typeof SendDetails>,
  'boardPicks' | 'onBoardPicks' | 'above' | 'onPost'
> & {
  archive: Archive;
  sends: Pick<
    SendsToPost,
    'isAsking' | 'chosenFor' | 'isReady' | 'readyCount' | 'problemOf' | 'blocked' | 'approve' | 'takeBack'
  >;
  clips: readonly Attempt[];
  /** One that has a problem stays in the list after it loses its page. */
  pageIds: ReadonlySet<string>;
  /** Still theirs to post, and waiting for a yes on their pages. */
  unanswered: readonly string[];
  /** Leaving throws away a yes of theirs, or something that they changed. */
  hasChanges: boolean;
  /** To the page of one that is still here. */
  onOpenPage: (id: string) => void;
  onEdited: (ids: readonly string[]) => void;
  /** To the last of the pages before this one, or null when there was none. */
  onBack: (() => void) | null;
  onClose: () => void;
};

/** Everything that Post is about, once each of them had its look. */
export function ApprovedSends({
  archive,
  sends,
  clips,
  pageIds,
  unanswered,
  hasChanges,
  onOpenPage,
  onEdited,
  onBack,
  onClose,
  ...details
}: ApprovedSendsProps) {
  const { t } = useTranslation('video');
  const { isAsking, chosenFor, isReady, readyCount, problemOf, approve, takeBack } = sends;
  const { requestClose } = useUnsavedSheetGuard({ visible: true, dirty: hasChanges, busy: isAsking, onClose });
  const close = useCallback(() => void requestClose(), [requestClose]);
  const [places, setPlaces] = useState<ReadonlyMap<string, PlaceToPost>>(new Map());
  const keepPlace = useCallback(
    (id: string, place: PlaceToPost) => setPlaces((before) => new Map(before).set(id, place)),
    [],
  );

  const ready = clips.flatMap((clip) => (isReady(clip.id) ? (chosenFor(clip.id) ?? []) : []));
  const rows = clips.flatMap((clip): SendDetail[] => {
    const { id } = clip;
    const problem = problemOf(id);
    const send = chosenFor(id);
    if (!problem && !send && !unanswered.includes(id)) {
      return [];
    }
    const place = isReady(id) ? (places.get(id) ?? null) : null;
    const target = place?.target ?? sendTarget(clip);
    return [
      {
        id,
        // It can have been found since they said yes.
        target: { ...target, climb: { ...target.climb, name: clip.climbName || target.climb.name } },
        still: <AttemptStill archive={archive} attempt={clip} isPlain focus={send?.edit.layout} style={styles.still} />,
        place,
        problem: problem ?? (send ? null : t('sendBatch.waiting')),
        onPress: isAsking || sends.blocked(id) || !pageIds.has(id) ? null : () => onOpenPage(id),
      },
    ];
  });
  return (
    <>
      {ready.map((send) => (
        <PlaceOfSend
          key={send.attempt.id}
          send={send}
          isAsking={isAsking}
          onPlace={keepPlace}
          approve={approve}
          takeBack={takeBack}
        />
      ))}
      <SendDetails
        sends={rows}
        leading={onBack ? { kind: 'back', onPress: onBack } : { kind: 'close', onPress: close }}
        number={readyCount + unanswered.length}
        isLinked={ready.some(({ attempt }) => attempt.link !== undefined)}
        isBusy={isAsking}
        onEdited={onEdited}
        {...details}
      />
    </>
  );
}

const styles = StyleSheet.create({ still: { width: '100%', height: '100%' } });
