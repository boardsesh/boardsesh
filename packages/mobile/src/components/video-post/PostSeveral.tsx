import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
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
import { severalBar } from './several-bar';
import { useClimbVideoAccess } from './use-climb-video-access';
import { useSendsToPost } from './use-sends-to-post';

type PostSeveralProps = { id: string; several: SeveralDraft['several']; onClose: () => void };

/** Several sends, one page each, and one question about all of them. It goes when they may not post any more. */
export default function PostSeveral({ id, several, onClose }: PostSeveralProps) {
  const { archive } = several;
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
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
  return clips ? (
    <Sends archive={archive} clips={clips} onClose={onClose} />
  ) : (
    <PostPage bar={severalBar({ several, post: t('post.post'), onClose })}>
      <ActivityIndicator accessibilityLabel={common('actions.loading')} color={storyColors.secondaryLabel} />
    </PostPage>
  );
}

type SendsProps = { archive: Archive; clips: readonly Attempt[]; onClose: () => void };

function Sends({ archive, clips, onClose }: SendsProps) {
  const { t } = useTranslation('video');
  const sends = useSendsToPost(archive, clips);
  const { open, stage, rounds, approved, receipts, isReady, problemOf, takeBack, approve, post, failed } = sends;
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(new Set());
  const [at, setAt] = useState<string | null>(null);
  /** What came of it is up, instead of a page. */
  const [isResult, setResult] = useState(false);
  const unfinished = useRef(new Map<string, UnfinishedSend>());

  const pages = open.filter(({ id }) => !leftOut.has(id));
  const page = pages.find(({ id }) => id === at) ?? pages[0];
  const slots = [...new Set(pages.map(sendSlot))];
  const place = page ? slots.indexOf(sendSlot(page)) : -1;
  // If only one climb remains, leaving out a take can reveal another video of it.
  const steps = slots.length === 1 ? pages.length : slots.length;
  /** The page of a climb: the video that has a yes, or the first one. */
  const pageOf = (slot: string | undefined) => {
    const those = pages.filter((clip) => sendSlot(clip) === slot);
    return those.find(({ id }) => sends.chosenFor(id)) ?? those[0];
  };
  const back = place > 0 ? pageOf(slots[place - 1]) : undefined;
  const next = pageOf(slots[place + 1]);
  const others = slots.filter((_, index) => index !== place).flatMap((slot) => pageOf(slot) ?? []);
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

  const goTo = useCallback((id: string) => {
    setAt(id);
    setResult(false);
  }, []);
  const agree = (send: ApprovedSend) => {
    if (!approve(send)) {
      return;
    }
    unfinished.current.delete(send.attempt.id);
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
    const rest = pages.filter(({ id }) => id !== clip.id);
    const index = pages.indexOf(clip);
    const after = rest[index] ?? rest.at(-1);
    if (after) {
      setAt(after.id);
    } else if (hasReceipts) {
      setResult(true);
    } else {
      onClose();
    }
  };

  const content = () => {
    if (isPosting || isResult || (!page && hasReceipts)) {
      return (
        <PostedSends
          archive={archive}
          sends={sends}
          clips={clips}
          pageIds={new Set(pages.map(({ id }) => id))}
          onOpenPage={goTo}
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
    const goBack = (left: UnfinishedSend | null) => {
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
        step={steps > 1 ? { index: place + 1, total: steps, onLeaveOut: () => leaveOut(page) } : null}
        approved={sends.chosenFor(page.id)}
        isLogGone={sends.isLogGone(page.id)}
        unfinished={unfinished.current.get(page.id) ?? null}
        isPosting={stage !== 'choosing'}
        problem={problemOf(page.id) ?? failed}
        onward={goesOnTo ? { kind: 'forward', label: t('yours.next') } : { kind: 'send', label: postLabel }}
        hasMore={approved.length > 0 || unfinished.current.size > 0}
        onApprove={agree}
        onTakeBack={takeBack}
        onBack={back || hasReceipts ? goBack : null}
        onClose={onClose}
      />
    );
  };
  return (
    <>
      {content()}
      {sends.rulesSheet}
    </>
  );
}
