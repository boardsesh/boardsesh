import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { withCropFor } from '@boardsesh/video-edit';
import type { Attempt } from '../../lib/attempts/types';
import { useArchive, type Archive } from '../../lib/attempts/use-archive';
import { sendSlot } from '../../lib/video-post/posted-sends';
import type { ApprovedSend } from '../../lib/video-post/send-batch';
import { useSavedClips } from '../attempts/use-saved-clips';
import { ActivityIndicator } from '../ActivityIndicator';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { dropVideoDraft, type SeveralDraft } from './open-post-video';
import { PostedSends } from './PostedSends';
import { PostPage } from './PostPage';
import { PostSendPage, type UnfinishedSend } from './PostSendPage';
import { SendCheck, type Checked } from './SendCheck';
import { sendEdit } from './send-draft';
import { severalBar } from './several-bar';
import { useClimbVideoAccess } from './use-climb-video-access';
import { useLookWords } from './use-look-words';
import { sendOf, useSendsToCheck } from './use-sends-to-check';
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
  return clips ? (
    <Sends archive={archive} surface={several.surface} clips={clips} waiting={waiting} onClose={onClose} />
  ) : (
    waiting
  );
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
  archive: Archive;
  surface: SeveralDraft['several']['surface'];
  clips: readonly Attempt[];
  waiting: ReactNode;
  onClose: () => void;
};

function Sends({ archive, surface, clips, waiting: stillChecking, onClose }: SendsProps) {
  const { t } = useTranslation('video');
  const sends = useSendsToPost(archive, clips, surface);
  const { open, stage, rounds, approved, receipts, isReady, problemOf, takeBack, approve, post, failed } = sends;
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(new Set());
  const [at, setAt] = useState<string | null>(null);
  /** What came of it is up, instead of a page. */
  const [isResult, setResult] = useState(false);
  const unfinished = useRef(new Map<string, UnfinishedSend>());

  /** The trim, the crop or the log is another one than it opened with, so leaving throws something away. */
  const [edited, setEdited] = useState<ReadonlySet<string>>(new Set());
  /** They opened a page from the list, so that is what its way back leads to. */
  const [isFromList, setFromList] = useState(false);
  const { checking, isCleared, reasonsOf, answer, show } = useSendsToCheck(open);
  const lookWords = useLookWords();

  const videos = open.filter(({ id }) => !leftOut.has(id));
  const slots = [...new Set(videos.map(sendSlot))];
  const videoOf = (slot: string | undefined) => sendOf(slot, videos, (id) => sends.chosenFor(id) !== null);
  /** One that was fine from the start gets a page after all when something is wrong with it by now. */
  const needsPage = (slot: string) => {
    const clip = videoOf(slot);
    return !clip || !isCleared(clip.id) || !isReady(clip.id) || problemOf(clip.id) !== null;
  };
  const steps = slots.filter(needsPage);
  const page = videos.find((clip) => clip.id === at && steps.includes(sendSlot(clip))) ?? videoOf(steps[0]);
  const place = page ? steps.indexOf(sendSlot(page)) : -1;
  // If only one climb remains, leaving out a take can reveal another video of it.
  const total = slots.length === 1 ? videos.length : steps.length;
  const back = place > 0 ? videoOf(steps[place - 1]) : undefined;
  const next = videoOf(steps[place + 1]);
  const others = slots.filter((slot) => !page || slot !== sendSlot(page)).flatMap((slot) => videoOf(slot) ?? []);
  const waiting = others.find(({ id }) => !isReady(id));
  const goesOnTo = next ?? waiting;
  const number = others.length + 1;

  const hasReceipts = receipts.length > 0;
  const isPosting = stage === 'posting';
  const seenRounds = useRef(rounds);
  useLayoutEffect(() => {
    if (seenRounds.current !== rounds) {
      seenRounds.current = rounds;
      // Nothing went up, so there is nothing to look back at. The first page says why.
      setResult(hasReceipts);
      if (!hasReceipts) {
        setAt(null);
      }
    }
  }, [rounds, hasReceipts]);

  const isChecking = checking.length > 0;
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
      answer(clip.id, approve({ ...checked.place, attempt: clip, edit }) ? [] : ['unsure']);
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
    setResult(false);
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
    takeBack(clip.id);
    unfinished.current.delete(clip.id);
    setLeftOut((before) => new Set([...before, clip.id]));
    const rest = videos.filter(({ id }) => id !== clip.id);
    if (rest.length > 0) {
      const after = rest.filter((other) => steps.includes(sendSlot(other)));
      const index = videos.filter((other) => steps.includes(sendSlot(other))).indexOf(clip);
      setAt((after[index] ?? after.at(-1))?.id ?? null);
    } else if (hasReceipts) {
      setResult(true);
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
    if (isPosting || isResult || (!page && (hasReceipts || slots.length > 0))) {
      return (
        <PostedSends
          archive={archive}
          sends={sends}
          clips={clips}
          pageIds={new Set(videos.map(({ id }) => id))}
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
            {rounds || approved.length ? t('sendBatch.skipped') : t('sendBatch.empty')}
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
        setResult(true);
      }
    };
    const postLabel = number > 1 ? t('yours.post', { number }) : t('post.post');
    return (
      <PostSendPage
        key={page.id}
        archive={archive}
        clip={page}
        step={slots.length > 1 || total > 1 ? { index: place + 1, total, onLeaveOut: () => leaveOut(page) } : null}
        approved={sends.chosenFor(page.id)}
        isLogGone={sends.isLogGone(page.id)}
        unfinished={unfinished.current.get(page.id) ?? null}
        isPosting={stage !== 'choosing'}
        problem={problemOf(page.id) ?? failed}
        onward={goesOnTo ? { kind: 'forward', label: t('yours.next') } : { kind: 'send', label: postLabel }}
        look={lookWords(reasonsOf(page.id))}
        hasChanges={hasChanges}
        onApprove={agree}
        onTakeBack={takeBack}
        onBack={back || hasReceipts || isFromList ? goBack : null}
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
