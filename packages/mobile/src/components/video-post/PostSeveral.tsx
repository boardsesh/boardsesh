import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { withCropFor } from '@boardsesh/video-edit';
import type { Attempt } from '../../lib/attempts/types';
import { callAttempt } from '../../lib/attempts/import-pipeline/attempt-after-all';
import { useArchive } from '../../lib/attempts/use-archive';
import { announceQueued } from '../../lib/announce-queued';
import { eligibleSend } from '../../lib/video-post/eligible-send';
import { sendsByClimb, sendSlot } from '../../lib/video-post/send-selection';
import type { ApprovedSend } from '../../lib/video-post/send-batch';
import { useSavedClips } from '../attempts/use-saved-clips';
import { ActivityIndicator } from '../ActivityIndicator';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { ApprovedSends } from './ApprovedSends';
import type { BoardPicks } from './group-details';
import { LastAttempt } from './LastAttempt';
import { dropVideoDraft, type SeveralDraft } from './open-post-video';
import { PostPage } from './PostPage';
import { PostSendPage, type UnfinishedSend } from './PostSendPage';
import { SendCheck, type Checked } from './SendCheck';
import { sendEdit } from './send-draft';
import { severalBar } from './several-bar';
import { useClimbVideoAccess } from './use-climb-video-access';
import { useSendsToCheck } from './use-sends-to-check';
import { useSendsToPost } from './use-sends-to-post';

type PostSeveralProps = { id: string; several: SeveralDraft['several']; onClose: () => void };

/**
 * One or more sends on their way to Boardsesh. Only one that needs a look has a page, and after those comes one page
 * about all of them, with Post. It goes when they may not post any more.
 */
export default function PostSeveral({ id, several, onClose }: PostSeveralProps) {
  const { archive } = several;
  const now = useArchive();
  const { canPost, canWatch } = useClimbVideoAccess();
  const isAllowed = canPost && canWatch && now?.owner === archive.owner && archive.current();
  useEffect(() => {
    if (!isAllowed) {
      onClose();
    }
  }, [isAllowed, onClose]);
  useEffect(() => () => dropVideoDraft(id), [id]);
  const clips = useSavedClips(archive, 'ids' in several ? several.ids : several.session, 'batch');
  if (!isAllowed) {
    return null;
  }
  const waiting = <Waiting several={several} onClose={onClose} />;
  return clips ? <Sends several={several} clips={clips} waiting={waiting} onClose={onClose} /> : waiting;
}

/** While the videos are read, and while there is no telling yet which of them need a look. */
function Waiting({ several, onClose }: Pick<PostSeveralProps, 'several' | 'onClose'>) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  return (
    <PostPage bar={severalBar({ several, post: t('post.post'), onClose })}>
      <ActivityIndicator accessibilityLabel={common('actions.loading')} color={storyColors.secondaryLabel} />
    </PostPage>
  );
}

/** Each asks the server and the phone a few things, and a library can have a lot of ticks. */
const CHECKS_AT_ONCE = 4;

/** What "It was an attempt" did on the page before. Without `undo` it couldn't be taken back. */
type LastAnswer = { id: string; undo: (() => Promise<boolean>) | null };

type SendsProps = {
  several: SeveralDraft['several'];
  clips: readonly Attempt[];
  waiting: ReactNode;
  onClose: () => void;
};

function Sends({ several, clips, waiting: stillChecking, onClose }: SendsProps) {
  const { archive, surface } = several;
  const { t } = useTranslation('video');
  const sends = useSendsToPost(archive, clips, surface, onClose);
  const { open, isAsking, approved, isReady, problemOf, takeBack, approve, post } = sends;
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(new Set());
  const [at, setAt] = useState<string | null>(null);
  /** The list of all of them is up, instead of a page. */
  const [isList, setList] = useState(false);
  const unfinished = useRef(new Map<string, UnfinishedSend>());

  /** The trim, the crop or the log is another one than it opened with, so leaving throws something away. */
  const [edited, setEdited] = useState<ReadonlySet<string>>(new Set());
  /** They opened a page from the list, so that is what its way back leads to. */
  const [isFromList, setFromList] = useState(false);
  /** The pages that came before the list. One that is only opened from the list is no step on the way to it. */
  const [walked, setWalked] = useState<ReadonlySet<string>>(new Set());
  const videos = useMemo(() => open.filter(({ id }) => !leftOut.has(id)), [open, leftOut]);
  const { checking, isCleared, reasonsOf, answer, show } = useSendsToCheck(
    videos,
    'ids' in several ? several.firstChoices : undefined,
  );
  const [isMarkFailed, setMarkFailed] = useState(false);
  const [last, setLast] = useState<LastAnswer | null>(null);
  /** A send again after all. Its page opens once the library says so. */
  const [returning, setReturning] = useState<string | null>(null);
  const [boardPicks, setBoardPicks] = useState<BoardPicks>(new Map());

  // Keep a climb in its first position even if its replacement is last in the draft.
  const visible = sendsByClimb(videos, (id) => sends.chosenFor(id) !== null);
  const slots = [...new Set(clips.map(sendSlot))].filter((slot) => visible.has(slot));
  const videoOf = (slot: string | undefined) => (slot === undefined ? undefined : visible.get(slot));
  /** One that was fine from the start gets a page after all when something is wrong with it by now. */
  const needsPage = (slot: string) => {
    const clip = videoOf(slot);
    if (clip && sends.blocked(clip.id)) {
      return false;
    }
    return !clip || !isCleared(clip.id) || !isReady(clip.id) || problemOf(clip.id) !== null;
  };
  const steps = slots.filter(needsPage);
  const page = videos.find((clip) => clip.id === at && steps.includes(sendSlot(clip))) ?? videoOf(steps[0]);
  const place = page ? steps.indexOf(sendSlot(page)) : -1;
  // An approval hides its siblings from open until that approval is taken back.
  // Only look behind the current page, never behind another occupied climb.
  const alternatives = page
    ? clips.filter(
        (clip) =>
          clip.id !== page.id && !leftOut.has(clip.id) && sendSlot(clip) === sendSlot(page) && eligibleSend(clip),
      )
    : [];
  const back = place > 0 ? videoOf(steps[place - 1]) : undefined;
  const next = videoOf(steps[place + 1]);
  const others = slots.filter((slot) => !page || slot !== sendSlot(page)).flatMap((slot) => videoOf(slot) ?? []);
  const waiting = others.find(({ id }) => !isReady(id));
  // From the list they came to change this one. What still waits for a yes comes after it, and nothing else.
  const goesOnTo = isFromList ? waiting : (next ?? waiting);

  const isChecking = checking.length > 0;
  // Keep their current edit mounted if an earlier take starts needing a look.
  if (returning !== null && videos.some(({ id }) => id === returning)) {
    setReturning(null);
    setAt(returning);
    setList(false);
  } else if (!isChecking && !isList && page && page.id !== at) {
    setAt(page.id);
  }
  const onChecked = useCallback(
    (clip: Attempt, checked: Checked) => {
      if ('reasons' in checked) {
        answer(clip.id, checked.reasons);
        return;
      }
      const edit = withCropFor(sendEdit(clip), clip);
      answer(clip.id, approve({ ...checked.place, attempt: clip, edit, isAutomatic: true }) ? [] : ['unsure']);
    },
    [approve, answer],
  );
  const keepEdited = (id: string, isEdited: boolean) => {
    if (isEdited) {
      setEdited((before) => new Set([...before, id]));
    }
  };

  const goTo = useCallback((id: string) => {
    setAt(id);
    setList(false);
    setMarkFailed(false);
    setLast(null);
  }, []);
  const openFromList = useCallback(
    (id: string) => {
      show(id);
      setFromList(true);
      goTo(id);
    },
    [show, goTo],
  );
  const agree = (send: ApprovedSend, isEdited: boolean) => {
    if (!approve(send)) {
      return;
    }
    unfinished.current.delete(send.attempt.id);
    if (send.attempt.isResetByEdit) {
      // Without that written down it only has a page once more.
      void archive.sawEdit(send.attempt).catch(() => {});
    }
    show(send.attempt.id);
    keepEdited(send.attempt.id, isEdited);
    if (!isFromList) {
      setWalked((before) => new Set([...before, send.attempt.id]));
    }
    // The other videos of that climb are out from here on, so this page has to stay the one it is.
    goTo(goesOnTo?.id ?? send.attempt.id);
    if (!goesOnTo) {
      setList(true);
    }
  };
  const leaveOut = (clip: Attempt) => {
    if (isAsking) {
      return;
    }
    takeBack(clip.id);
    unfinished.current.delete(clip.id);
    setLeftOut((before) => new Set([...before, clip.id]));
    if (slots.length > 1 || alternatives.length > 0) {
      // Stay on this climb while it has another take, regardless of library order.
      const replacement = sendsByClimb(alternatives).get(sendSlot(clip));
      const goesTo = replacement ?? (isFromList ? undefined : goesOnTo);
      setAt(goesTo?.id ?? null);
      setMarkFailed(false);
      setLast(null);
      if (!goesTo) {
        setList(true);
      }
    } else {
      onClose();
    }
  };
  /** The same as their word on any other video of theirs. It stays in the library, and only leaves this. */
  const markAttempt = async (clip: Attempt) => {
    if (isAsking) {
      return;
    }
    setMarkFailed(false);
    let undo: LastAnswer['undo'];
    try {
      undo = await callAttempt(archive, clip.id);
    } catch {
      setMarkFailed(true);
      return;
    }
    if (archive.current()) {
      announceQueued(t('bulk.attempt'));
      leaveOut(clip);
      setLast({ id: clip.id, undo });
    }
  };
  const undoAttempt = async ({ id, undo }: LastAnswer) => {
    if (isAsking || !undo) {
      return;
    }
    setLast(null);
    const isSendAgain = await undo().catch(() => false);
    if (!archive.current()) {
      return;
    }
    if (isSendAgain) {
      setLeftOut((before) => new Set([...before].filter((other) => other !== id)));
      setReturning(id);
    } else {
      setLast({ id, undo: null });
    }
  };

  /** The page that the list came after. */
  const lastStep = steps.flatMap((slot) => videoOf(slot) ?? []).findLast(({ id }) => walked.has(id));
  const backToStep = (id: string) => {
    setFromList(false);
    goTo(id);
  };
  /** Leaving throws away something they said or changed. */
  const hasChanges = videos.some(({ id }) => edited.has(id)) || approved.some(({ isAutomatic }) => !isAutomatic);
  /** Without a yes and without a word about why. They went back from its page after they changed something there. */
  const unanswered = slots.flatMap((slot) => {
    const clip = videoOf(slot);
    return clip && !isReady(clip.id) && problemOf(clip.id) === null ? clip.id : [];
  });

  const content = () => {
    if (isChecking) {
      return stillChecking;
    }
    // Without a page to show it is the list under the question, and the way to change one of them after a no.
    if (isList || (!page && slots.length > 0)) {
      return (
        <ApprovedSends
          archive={archive}
          sends={sends}
          clips={clips}
          pageIds={new Set([...visible.values()].map(({ id }) => id))}
          unanswered={unanswered}
          hasChanges={hasChanges}
          onOpenPage={openFromList}
          onEdited={(ids) => setEdited((before) => new Set([...before, ...ids]))}
          boardPicks={boardPicks}
          onBoardPicks={setBoardPicks}
          above={last && <LastAttempt hasFailed={last.undo === null} onUndo={() => void undoAttempt(last)} />}
          onBack={lastStep ? () => backToStep(lastStep.id) : null}
          onPost={() => (unanswered.length > 0 ? openFromList(unanswered[0]) : post())}
          onClose={onClose}
        />
      );
    }
    if (!page) {
      return (
        <PostPage bar={{ title: t('post.post'), leading: { kind: 'close', onPress: onClose } }}>
          <Text color={storyColors.secondaryLabel}>
            {approved.length ? t('sendBatch.skipped') : t('sendBatch.empty')}
          </Text>
        </PostPage>
      );
    }
    /** For when they come back to this page, which they leave without a yes. */
    const keepPage = (left: UnfinishedSend | null, isEdited: boolean) => {
      keepEdited(page.id, isEdited);
      if (left && !sends.chosenFor(page.id)) {
        unfinished.current.set(page.id, left);
      }
    };
    const goBack = (left: UnfinishedSend | null, isEdited: boolean) => {
      keepPage(left, isEdited);
      if (back && !isFromList) {
        goTo(back.id);
      } else {
        setList(true);
      }
    };
    // A changed filing invalidates the approval. Keep the edit they made on this same video.
    const previous = approved.find((send) => send.attempt.id === page.id && !send.isAutomatic);
    const priorEdit = previous && { attempt: previous.attempt, edit: previous.edit, place: null };
    return (
      <PostSendPage
        key={page.id}
        archive={archive}
        clip={page}
        title={steps.length > 1 && !isFromList ? t('sendBatch.step', { index: place + 1, total: steps.length }) : null}
        onLeaveOut={slots.length > 1 || alternatives.length > 0 ? () => leaveOut(page) : null}
        onAttempt={() => void markAttempt(page)}
        approved={sends.chosenFor(page.id)}
        isLogGone={sends.isLogGone(page.id)}
        unfinished={unfinished.current.get(page.id) ?? priorEdit ?? null}
        isPosting={isAsking}
        problem={isMarkFailed ? t('attempts.changeFailed') : problemOf(page.id)}
        reasons={reasonsOf(page)}
        hasChanges={hasChanges}
        onApprove={agree}
        onTakeBack={takeBack}
        lastAttempt={
          last && {
            hasFailed: last.undo === null,
            onUndo: (left, isEdited) => {
              keepPage(left, isEdited);
              void undoAttempt(last);
            },
          }
        }
        onBack={back || isFromList ? goBack : null}
        onClose={onClose}
      />
    );
  };
  return (
    <>
      {checking.slice(0, CHECKS_AT_ONCE).map((clip) => (
        <SendCheck key={clip.id} archive={archive} clip={clip} onChecked={onChecked} />
      ))}
      {content()}
      {sends.rulesSheet}
    </>
  );
}
