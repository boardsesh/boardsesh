import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { mostZoomOf, canCrop, cropOf, isFullScreenPortrait, layoutOf } from '@boardsesh/video-edit';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import { canOpenVideo } from '../../lib/video-edit/exporter';
import { lastStickerOf, type LastSticker } from '../../lib/video-edit/last-sticker';
import { setSetting, useSetting } from '../../settings';
import { PlainVideo } from '../video-compare/PlainVideo';
import { PlayerStills } from '../video-post/PlayerStills';
import { VideoNotice } from '../video-post/PostVideo';
import { TrimAndCrop } from '../video-post/TrimAndCrop';
import { useReelShare } from '../video-post/use-reel-share';
import { InstagramAfter } from './InstagramAfter';
import { InstagramEditorView } from './InstagramEditorView';
import type { InstagramSequence, InstagramSource } from './instagram-source';
import { useStickerClimb } from './sticker-climb';
import { useDrawnClip } from './use-drawn-clip';
import { useInstagramEdit, useLateOpening } from './use-instagram-edit';
import { useInstagramTarget } from './use-instagram-target';
import { useLoggedSend } from './use-logged-send';
import { useSharingWords } from './use-sharing-words';

export type InstagramScreenProps = {
  /** Whoever opened this keeps the file, and gives it back. */
  source: InstagramSource;
  /** The account that shares. Whatever is made here never outlives its sign-out. */
  generation: number;
  sequence?: InstagramSequence;
  onClose: () => void;
};

/** A video of the climber on its way to Instagram, whether it is on Boardsesh or not. */
export default function InstagramScreen({ source, generation, sequence, onClose }: InstagramScreenProps) {
  const { t } = useTranslation('video');
  const { uri, clipMs, bytes, isLent, isSame, isPosted, isSend } = source;
  const target = useInstagramTarget(source.target);
  const climb = useStickerClimb(target);
  const logged = useLoggedSend(target.climb);
  const send = isSend ? logged : null;
  /** Once Instagram has opened there is another page. */
  const [isAfter, setAfter] = useState(false);
  const copy = useInstagramEdit(source, { hasBoard: climb.board !== null, send });
  const { aspect, opened, editor, trimmer, isTrimming, openTrim, closeTrim, finishTrim, playback } = copy;
  const { player, isReady, hasFailed, pause } = copy.preview;
  const { edit } = editor;

  const { draw, sheet } = useDrawnClip({ target, edit, aspect, generation });
  const [hasShared] = useSetting('videoSharedToInstagram');
  /** The sticker that was on it by itself. */
  const byItself = useRef<LastSticker>('none');
  const finish = useCallback(() => {
    const last = lastStickerOf(edit);
    // Only a choice of theirs. A Spraywall has no board to open with, and that says nothing about the next video.
    if (last !== null && last !== byItself.current) {
      setSetting('videoLastSticker', last);
    }
    setSetting('videoSharedToInstagram', true);
    const { trim, layout } = edit;
    const isTrimmed = trim.startMs !== opened.trim.startMs || trim.endMs !== opened.trim.endMs;
    source.onTrimCrop?.({
      ...(isTrimmed && { trim }),
      ...(layout !== opened.layout && { layout: layout ?? null }),
    });
    setAfter(true);
    source.onOpened();
  }, [edit, opened, source]);
  const reel = useReelShare({
    target,
    uri,
    edit,
    clipMs,
    bytes,
    isLent,
    isSame,
    isPosted,
    generation,
    draw,
    onOpened: finish,
  });
  const words = useSharingWords(reel);
  const { share, isSharing, making } = reel;
  byItself.current = useLateOpening(copy, isAfter || isSharing);

  // One discard prompt for Cancel and Skip. Keep the action they tapped until they answer.
  const departure = useRef<(() => void) | null>(null);
  const { requestClose } = useUnsavedSheetGuard({
    visible: true,
    dirty: editor.canUndo,
    busy: isSharing,
    onClose: () => departure.current?.(),
    question: { title: t('editor.discard'), confirm: t('editor.discardConfirm') },
  });
  const leave = useCallback(
    async (go: () => void) => {
      if (isSharing || departure.current) {
        return;
      }
      departure.current = go;
      try {
        await requestClose();
      } finally {
        departure.current = null;
      }
    },
    [isSharing, requestClose],
  );
  const next = sequence?.onNext;
  const stop = making?.stop;
  const cancel = useCallback(() => {
    if (stop) {
      stop();
    } else {
      void leave(onClose);
    }
  }, [stop, leave, onClose]);
  const stills = useCallback(
    (width: number) => (
      <PlayerStills player={player} isReady={isReady} seconds={clipMs / 1000} aspect={aspect} width={width} />
    ),
    [player, isReady, clipMs, aspect],
  );
  const waitingForPreview = !!sequence && (sequence.isAdvancing || !isReady || hasFailed);
  const shareIt = useCallback(() => {
    if (departure.current || waitingForPreview) {
      return;
    }
    pause();
    share();
  }, [pause, share, waitingForPreview]);

  if (isAfter) {
    return (
      <>
        <InstagramAfter
          target={target}
          sequence={sequence}
          isPosted={isPosted}
          reel={reel}
          problem={words.problem ?? words.wrong}
          onClose={onClose}
        />
        {sheet}
      </>
    );
  }
  const picture = <PlainVideo player={player} />;
  const notice = <VideoNotice isReady={isReady} hasFailed={hasFailed} />;
  return (
    <>
      {isTrimming ? (
        <TrimAndCrop
          clipMs={clipMs}
          aspect={aspect}
          editor={trimmer}
          playback={playback}
          first={{ ...cropOf(edit, aspect), fit: layoutOf(edit, aspect).fit }}
          mostZoom={mostZoomOf(source)}
          canCrop={canCrop(source)}
          isForInstagram
          hasBars={!isFullScreenPortrait(source)}
          video={picture}
          notice={notice}
          stills={stills}
          onCancel={closeTrim}
          onDone={finishTrim}
        />
      ) : (
        <InstagramEditorView
          target={target}
          position={sequence?.position}
          savedTrim={source.savedTrim}
          checkFinishBeforePost={source.checkFinishBeforePost}
          onSkip={next && !isSharing ? () => void leave(next) : undefined}
          aspect={aspect}
          editor={editor}
          playback={playback}
          canOpen={canOpenVideo()}
          tries={send && send.tries > 1 ? send.tries : null}
          video={picture}
          notice={notice}
          sharing={{
            isSharing,
            waitingForPreview,
            percent: making?.percent ?? null,
            isMade: making?.isMade,
            problem: words.problem,
            // Once is enough: the rules say it too.
            note: words.wrong ?? (hasShared ? null : t('post.people')),
          }}
          onTrimCrop={openTrim}
          onShare={shareIt}
          onCancel={cancel}
        />
      )}
      {sheet}
    </>
  );
}
