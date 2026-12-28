import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LONGEST_MS, type VideoLayout } from '@boardsesh/video-edit';
import { cropPatch, trimPatch } from '../../lib/attempts/clip-edit';
import type { Attempt } from '../../lib/attempts/types';
import { useArchive, type Archive } from '../../lib/attempts/use-archive';
import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import type { InstagramSequence, InstagramSource } from '../video-editor/instagram-source';
import InstagramScreen from '../video-editor/InstagramScreen';
import { dropVideoDraft, type ClipDraft } from './open-post-video';
import { OpeningClip } from './OpeningClip';
import { useOpenedSend, type OpenedSend } from './use-opened-send';

type InstagramClipProps = { id: string; clip: ClipDraft['instagram']; onClose: () => void };

/** A private video on its way to Instagram, a send or an attempt. Boardsesh doesn't get it. */
export default function InstagramClip({ id, clip, onClose }: InstagramClipProps) {
  const { archive } = clip;
  const now = useArchive();
  const isTheirs = now?.owner === archive.owner && archive.current();
  useEffect(() => {
    if (!isTheirs) {
      onClose();
    }
  }, [isTheirs, onClose]);
  useEffect(() => () => dropVideoDraft(id), [id]);
  // What was filmed here is still a file, and it stays one while it is being cut.
  useLayoutEffect(() => archive.films.hold(), [archive]);
  if (!isTheirs) {
    return null;
  }
  return 'attempt' in clip ? (
    <OpenClip archive={archive} attempt={clip.attempt} onClose={onClose} />
  ) : (
    <SelectedSends archive={archive} ids={clip.ids} onClose={onClose} />
  );
}

type ClipPage = { archive: Archive; onClose: () => void };

// Next and Share use the same spot in the top bar. Keep a double tap on one video.
const DOUBLE_TAP_MS = 350;

function SelectedSends({ archive, ids, onClose }: ClipPage & { ids: readonly string[] }) {
  const { t } = useTranslation('video');
  const [index, setIndex] = useState(0);
  const [settled, setSettled] = useState(0);
  const isAdvancing = index !== settled;
  useEffect(() => {
    if (isAdvancing) {
      const timer = setTimeout(() => setSettled(index), DOUBLE_TAP_MS);
      return () => clearTimeout(timer);
    }
  }, [index, isAdvancing]);
  const next = () => {
    if (archive.current()) {
      // A second tap on the old page can't skip the next one.
      setIndex((current) => (current === index ? index + 1 : current));
    }
  };
  const sequence = {
    position: t('pager.position', { number: index + 1, total: ids.length }),
    isAdvancing,
    onNext: !isAdvancing && index + 1 < ids.length ? next : undefined,
  };
  // Release the previous Photos file, player and edit before opening another.
  return <SelectedSend key={index} id={ids[index]} archive={archive} sequence={sequence} onClose={onClose} />;
}

/** Read each send when they reach it. A trip to Instagram can outlast changes to the library. */
function SelectedSend({ id, archive, sequence, onClose }: ClipPage & { id: string; sequence: InstagramSequence }) {
  const { t } = useTranslation('video');
  const [turn, setTurn] = useState(0);
  const [attempt, setAttempt] = useState<Attempt | null>();
  useEffect(() => {
    let active = true;
    const current = () => active && archive.current();
    const read = async () => {
      let clip = await archive.links.known(id);
      if (current() && clip?.outcome === 'send' && (!clip.link || clip.isKept) && !archive.uri(id)) {
        await archive.download(id);
        if (!current()) {
          return;
        }
        clip = await archive.links.known(id);
      }
      if (current()) {
        setAttempt(clip?.outcome === 'send' ? clip : null);
      }
    };
    void read().catch(() => {
      if (current()) {
        setAttempt(null);
      }
    });
    return () => {
      active = false;
    };
  }, [archive, id, turn]);
  const tryAgain = () => {
    setAttempt(undefined);
    setTurn((before) => before + 1);
  };
  return attempt ? (
    <OpenClip archive={archive} attempt={attempt} sequence={sequence} onClose={onClose} />
  ) : (
    <OpeningReel
      sequence={sequence}
      onClose={onClose}
      opening={{ cloud: null, problem: attempt === null ? t('archiveCompare.missing') : null, tryAgain }}
    />
  );
}

type OpeningReelProps = {
  onClose: () => void;
  sequence?: InstagramSequence;
  opening: Parameters<typeof OpeningClip>[0]['opening'];
};

function OpeningReel({ onClose, sequence, opening }: OpeningReelProps) {
  const { t } = useTranslation('video');
  return (
    <OpeningClip
      bar={{
        title: 'Instagram',
        leading: { kind: 'cancel', onPress: onClose },
        trailing: sequence?.onNext ? { kind: 'forward', label: t('bulk.skip'), onPress: sequence.onNext } : undefined,
      }}
      about={[sequence?.position]}
      opening={opening}
    />
  );
}

const nothing = () => {};

/** All of it, with bars, is only for Instagram. */
const cropped = (layout: VideoLayout | null) => (layout?.fit === 'fit' ? {} : cropPatch(layout));

function sourceOf(archive: Archive, { attempt, draft }: OpenedSend): InstagramSource {
  const { target, video, bytes, archive: lent } = draft;
  const isSame = lent.linked?.isSame;
  // Instagram opens a longer one at its last minute only, and what they pick in that is just for Instagram.
  const isCutToFit = attempt.endMs - attempt.startMs > LONGEST_MS;
  const keep = async ({ trim, layout }: Parameters<NonNullable<InstagramSource['onTrimCrop']>>[0]) => {
    const patch = { ...(trim && !isCutToFit && trimPatch(trim)), ...(layout !== undefined && cropped(layout)) };
    // Both were picked on this video. After an edit in their photos they say nothing.
    if (Object.keys(patch).length > 0 && (!isSame || (await isSame())) && archive.current()) {
      await archive.update(attempt.id, patch);
    }
  };
  return {
    target,
    uri: video.uri,
    width: video.width,
    height: video.height,
    clipMs: video.seconds * 1000,
    bytes,
    edit: lent.edit,
    savedTrim: lent.savedTrim,
    isLent: true,
    isSame,
    isSend: attempt.outcome === 'send',
    checkFinishBeforePost: attempt.checkFinishBeforePost,
    isPosted: false,
    onTrimCrop: (changed) => void keep(changed).catch(nothing),
    onOpened: nothing,
    release: nothing,
  };
}

type OpenClipProps = ClipPage & { attempt: Attempt; sequence?: InstagramSequence };

function OpenClip({ archive, attempt, sequence, onClose }: OpenClipProps) {
  const { t } = useTranslation('video');
  const [generation] = useState(captureAuthCredentialGeneration);
  const { opened, ...opening } = useOpenedSend(archive, attempt);
  const source = useMemo(() => opened && sourceOf(archive, opened), [archive, opened]);
  // Photos can take minutes to open and returns the latest outcome alongside the file.
  if (sequence && source && !source.isSend) {
    return (
      <OpeningReel
        sequence={sequence}
        onClose={onClose}
        opening={{ ...opening, problem: t('archiveCompare.missing') }}
      />
    );
  }
  return source ? (
    <InstagramScreen source={source} generation={generation} sequence={sequence} onClose={onClose} />
  ) : (
    <OpeningReel sequence={sequence} onClose={onClose} opening={opening} />
  );
}
