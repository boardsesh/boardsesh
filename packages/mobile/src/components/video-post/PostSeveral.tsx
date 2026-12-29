import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { withCropFor } from '@boardsesh/video-edit';
import type { Attempt } from '../../lib/attempts/types';
import { useArchive } from '../../lib/attempts/use-archive';
import { eligibleSend } from '../../lib/video-post/eligible-send';
import { sendsByClimb, sendSlot } from '../../lib/video-post/send-selection';
import type { ApprovedSend } from '../../lib/video-post/send-batch';
import { useSavedClips } from '../attempts/use-saved-clips';
import { ActivityIndicator } from '../ActivityIndicator';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { ApprovedSends } from './ApprovedSends';
import { dropVideoDraft, type SeveralDraft } from './open-post-video';
import { PostPage } from './PostPage';
import { PostSendPage, type UnfinishedSend } from './PostSendPage';
import { SendCheck, type Checked, type CheckReason } from './SendCheck';
import { sendEdit } from './send-draft';
import { severalBar } from './several-bar';
import { useClimbVideoAccess } from './use-climb-video-access';
import { useLookWords } from './use-look-words';
import { useSendsToCheck } from './use-sends-to-check';
import { useSendsToPost } from './use-sends-to-post';

type PostSeveralProps = { id: string; several: SeveralDraft['several']; onClose: () => void };

/**
 * Several sends and one question about all of them. Only one that needs a look has a page before that. It goes when
 * they may not post any more.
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
  const videos = useMemo(() => open.filter(({ id }) => !leftOut.has(id)), [open, leftOut]);
  const { checking, isCleared, reasonsOf, answer, show } = useSendsToCheck(
    videos,
    'ids' in several ? several.firstChoices : undefined,
  );
  const lookWords = useLookWords();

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
  const total = slots.length === 1 ? alternatives.length + 1 : steps.length;
  const back = place > 0 ? videoOf(steps[place - 1]) : undefined;
  const next = videoOf(steps[place + 1]);
  const others = slots.filter((slot) => !page || slot !== sendSlot(page)).flatMap((slot) => videoOf(slot) ?? []);
  const waiting = others.find(({ id }) => !isReady(id));
  const goesOnTo = next ?? waiting;
  const number = others.length + 1;

  const isChecking = checking.length > 0;
  // Keep their current edit mounted if an earlier take starts needing a look.
  if (!isChecking && !isList && page && page.id !== at) {
    setAt(page.id);
  }
  const isAllFine = !isChecking && slots.length > 0 && steps.length === 0;
  const hasAsked = useRef(false);
  useEffect(() => {
    // Their tap on Post was about these, so the question comes without another one. After a no it is up to them.
    if (isAllFine && !hasAsked.current) {
      hasAsked.current = true;
      post();
    }
  }, [isAllFine, post]);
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
    // The other videos of that climb are out from here on, so this page has to stay the one it is.
    setAt(goesOnTo?.id ?? send.attempt.id);
    if (!goesOnTo) {
      post();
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
      setAt((replacement ?? next ?? back)?.id ?? null);
    } else {
      onClose();
    }
  };

  const hasChanges = videos.some(({ id }) => edited.has(id));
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
    const goBack = (left: UnfinishedSend | null, isEdited: boolean) => {
      keepEdited(page.id, isEdited);
      if (left && !sends.chosenFor(page.id)) {
        unfinished.current.set(page.id, left);
      }
      if (back) {
        goTo(back.id);
      } else {
        setList(true);
      }
    };
    const postLabel = number > 1 ? t('yours.post', { number }) : t('post.post');
    // A changed filing invalidates the approval. Keep the edit they made on this same video.
    const previous = approved.find((send) => send.attempt.id === page.id && !send.isAutomatic);
    const priorEdit = previous && { attempt: previous.attempt, edit: previous.edit, place: null };
    const reasons: readonly CheckReason[] = reasonsOf(page);
    return (
      <PostSendPage
        key={page.id}
        archive={archive}
        clip={page}
        step={slots.length > 1 || total > 1 ? { index: place + 1, total, onLeaveOut: () => leaveOut(page) } : null}
        approved={sends.chosenFor(page.id)}
        isLogGone={sends.isLogGone(page.id)}
        unfinished={unfinished.current.get(page.id) ?? priorEdit ?? null}
        isPosting={isAsking}
        problem={problemOf(page.id)}
        onward={goesOnTo ? { kind: 'forward', label: t('yours.next') } : { kind: 'send', label: postLabel }}
        look={lookWords(reasons.filter((reason) => reason !== 'caption'))}
        captioned={reasons.includes('caption')}
        hasChanges={hasChanges}
        onApprove={agree}
        onTakeBack={takeBack}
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
