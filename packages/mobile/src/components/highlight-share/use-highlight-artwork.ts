import { SHARED_EVENTS } from '@boardsesh/analytics';
import {
  CREATE_INSTAGRAM_ARTWORK,
  type CreateInstagramArtworkMutation,
  type CreateInstagramArtworkMutationVariables,
  type InstagramArtworkInput,
  type InstagramArtworkStyle,
} from '@boardsesh/graphql/operations';
import { setImageAsync, setStringAsync } from 'expo-clipboard';
import { launchImageLibraryAsync } from 'expo-image-picker';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useGradeFormat } from '../../hooks/use-grade-format';
import type { HighlightTarget } from '../../hooks/use-highlight-share';
import { track } from '../../lib/analytics';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { getHttpClient } from '../../lib/graphql/client';
import { canCopyReelCaption, isInstagramAvailable, shareInstagramArtwork } from '../../lib/instagram-share';
import { stagePickedClip, validateShareImage, withTemporaryShareImage } from '../../lib/temporary-share-image';

type Action = 'story' | 'reel' | 'save' | 'copySticker';
type Feedback =
  | 'copiedLink'
  | 'copyLinkFailed'
  | 'copiedCaption'
  | 'copyCaptionFailed'
  | 'copiedSticker'
  | 'copyStickerFailed'
  | 'saved'
  | 'invalidClip'
  | 'failed'
  | 'saveFailed';
type Preview = { input: InstagramArtworkInput; image: string | null };

async function render(input: InstagramArtworkInput, generation: number, signal: AbortSignal) {
  const result = await getHttpClient().request<CreateInstagramArtworkMutation, CreateInstagramArtworkMutationVariables>(
    {
      document: CREATE_INSTAGRAM_ARTWORK,
      variables: { input },
      signal,
    },
  );
  const png = result.createInstagramArtwork;
  if (!png) {
    throw new Error('Artwork unavailable');
  }
  validateShareImage(png, generation);
  return png;
}

export function useHighlightArtwork(
  target: HighlightTarget,
  generation: number,
  style: InstagramArtworkStyle | null,
  crew: boolean,
  onOpened: () => void,
  {
    reelCaption,
    story = false,
    reelAvailable = false,
  }: { reelCaption?: string; story?: boolean; reelAvailable?: boolean } = {},
) {
  const { gradeFormat } = useGradeFormat();
  const [available, setAvailable] = useState<{ story: boolean; reel: boolean } | undefined>(
    reelAvailable ? { story: false, reel: true } : undefined,
  );
  const [preview, setPreview] = useState<Preview>();
  const [retryCount, setRetryCount] = useState(0);
  const [busy, setBusy] = useState<Action | 'copyLink' | 'copyCaption'>();
  const [feedback, setFeedback] = useState<Feedback>();
  const flight = useRef<AbortController | null>(null);
  const input = useMemo<InstagramArtworkInput | null>(
    () =>
      style && {
        ...(target.kind === 'session'
          ? { kind: target.kind, id: target.id, crew: target.scope === 'crew' || (target.scope === 'both' && crew) }
          : target),
        gradeFormat,
        style,
        branded: !story,
      },
    [target, style, gradeFormat, crew, story],
  );

  const cancel = useCallback(() => {
    flight.current?.abort();
    flight.current = null;
  }, []);

  useEffect(() => {
    // Add Beta already checked Reel support and has no destination menu.
    if (reelAvailable) {
      return;
    }
    void Promise.all([isInstagramAvailable('story'), isInstagramAvailable('reel')]).then(([story, reel]) =>
      setAvailable({ story, reel }),
    );
  }, [reelAvailable]);

  useEffect(() => {
    setFeedback(undefined);
    setPreview(undefined);
    setBusy(undefined);
    if (!input) {
      return;
    }
    const controller = new AbortController();
    void render(input, generation, controller.signal).then(
      (image) => {
        if (!controller.signal.aborted) {
          setPreview({ input, image });
        }
      },
      () => {
        if (!controller.signal.aborted) {
          setPreview({ input, image: null });
        }
      },
    );
    return () => {
      cancel();
      controller.abort();
    };
  }, [input, generation, retryCount, cancel]);

  // Never flash a previous style or another crew's image while the new request starts.
  const image = preview?.input === input ? preview.image : undefined;
  const canCopySticker = style === 'beta' || style === 'text';

  // Text works even if the preview fails. Serialize all clipboard writes with
  // the Instagram handoff, which can replace the clipboard on iOS.
  async function copyText(action: 'copyLink' | 'copyCaption', text: string) {
    if (flight.current || !isAuthCredentialGenerationCurrent(generation)) {
      return;
    }
    const controller = new AbortController();
    flight.current = controller;
    setBusy(action);
    setFeedback(undefined);
    const copied = await setStringAsync(text).catch(() => false);
    if (flight.current === controller) {
      flight.current = null;
      setBusy(undefined);
      if (!isAuthCredentialGenerationCurrent(generation)) {
        return;
      }
      if (action === 'copyLink') {
        setFeedback(copied ? 'copiedLink' : 'copyLinkFailed');
      } else {
        setFeedback(copied ? 'copiedCaption' : 'copyCaptionFailed');
        if (copied && target.kind === 'climb') {
          track(SHARED_EVENTS.BetaCaptionCopied, { boardType: target.boardType, climbUuid: target.id });
        }
      }
    }
  }

  async function send(action: Action) {
    const sticker = style !== 'card';
    if (!input || !image || flight.current || !isAuthCredentialGenerationCurrent(generation)) {
      return;
    }
    if (action === 'copySticker' && !canCopySticker) {
      return;
    }
    if ((action === 'story' || action === 'reel') && (!available?.[action] || (action === 'reel' && !sticker))) {
      return;
    }
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && isAuthCredentialGenerationCurrent(generation);
    flight.current = controller;
    setBusy(action);
    setFeedback(undefined);
    let stagedClip: ReturnType<typeof stagePickedClip>;
    let handedOff = false;
    try {
      if (action === 'reel') {
        const result = await launchImageLibraryAsync({ mediaTypes: ['videos'], videoMaxDuration: 60 });
        if (result.canceled) {
          return;
        }
        const [clip] = result.assets;
        if (!clip) {
          return;
        }
        stagedClip = stagePickedClip(clip.uri, generation);
        if (!current()) {
          return;
        }
        if (!stagedClip || (clip.duration != null && (clip.duration < 3000 || clip.duration > 60_000))) {
          setFeedback('invalidClip');
          return;
        }
      }
      // Recheck private access after preview and any time spent picking a clip.
      // Direct Stories must omit the wordmark. Saved artwork and Reel stickers carry it.
      const fresh = await render({ ...input, branded: action !== 'story' }, generation, controller.signal);
      if (!current()) {
        return;
      }
      if (action === 'copySticker') {
        await setImageAsync(fresh.slice('data:image/png;base64,'.length));
        if (current()) {
          setFeedback('copiedSticker');
        }
        return;
      }
      await withTemporaryShareImage(
        fresh,
        generation,
        async (imageUri) => {
          if (!current()) {
            return;
          }
          const caption = action === 'reel' && canCopyReelCaption() ? reelCaption : undefined;
          await shareInstagramArtwork({ action, imageUri, sticker, videoUri: stagedClip?.uri, caption });
          handedOff = true;
        },
        action !== 'save',
      );
      if (!current()) {
        return;
      }
      if (action === 'save') {
        setFeedback('saved');
      } else {
        onOpened();
      }
    } catch {
      if (current()) {
        const failures = {
          story: 'failed',
          reel: 'failed',
          save: 'saveFailed',
          copySticker: 'copyStickerFailed',
        } as const;
        setFeedback(failures[action]);
      }
    } finally {
      stagedClip?.release(handedOff);
      if (flight.current === controller) {
        flight.current = null;
        setBusy(undefined);
      }
    }
  }

  return {
    available,
    busy,
    feedback,
    image,
    canCopySticker,
    copyText,
    send,
    cancel,
    retry: () => setRetryCount((count) => count + 1),
  };
}
