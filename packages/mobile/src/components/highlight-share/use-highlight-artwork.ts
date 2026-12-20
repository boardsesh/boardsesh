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
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { getHttpClient } from '../../lib/graphql/client';
import { isBetaReelAvailable, isInstagramAvailable, shareInstagramArtwork } from '../../lib/instagram-share';
import { stagePickedClip, validateShareImage, withTemporaryShareImage } from '../../lib/temporary-share-image';

type Action = 'story' | 'reel' | 'save' | 'copySticker';
type Feedback =
  | 'copiedLink'
  | 'copyLinkFailed'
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
  { reelCaption, story = false }: { reelCaption?: string; story?: boolean } = {},
) {
  const { gradeFormat } = useGradeFormat();
  const [available, setAvailable] = useState<{ story: boolean; reel: boolean }>();
  const [preview, setPreview] = useState<Preview>();
  const [retryCount, setRetryCount] = useState(0);
  const [busy, setBusy] = useState<Action | 'copyLink'>();
  const [feedback, setFeedback] = useState<Feedback>();
  const flight = useRef<AbortController | null>(null);
  const betaComposer = reelCaption !== undefined;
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
    if (betaComposer) {
      void isBetaReelAvailable().then((reel) => setAvailable({ story: false, reel }));
      return;
    }
    void Promise.all([isInstagramAvailable('story'), isInstagramAvailable('reel')]).then(([story, reel]) =>
      setAvailable({ story, reel }),
    );
  }, [betaComposer]);

  // The beta sheet also opens for attaching an existing link. Don't render
  // artwork for the camera-only flow or a binary without caption support.
  const previewEnabled = !betaComposer || available?.reel === true;
  useEffect(() => {
    setFeedback(undefined);
    setPreview(undefined);
    setBusy(undefined);
    if (!input || !previewEnabled) {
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
  }, [input, generation, retryCount, cancel, previewEnabled]);

  // Never flash a previous style or another crew's image while the new request starts.
  const image = preview?.input === input ? preview.image : undefined;
  const canCopySticker = style === 'beta' || style === 'text';

  // Links work before artwork loads. A link and a sticker share the same
  // clipboard, so keep only the result of the last write visible.
  async function copyLink(url: string) {
    if (flight.current || !isAuthCredentialGenerationCurrent(generation)) {
      return;
    }
    const controller = new AbortController();
    flight.current = controller;
    setBusy('copyLink');
    setFeedback(undefined);
    const copied = await setStringAsync(url).catch(() => false);
    if (flight.current === controller) {
      flight.current = null;
      setBusy(undefined);
      if (isAuthCredentialGenerationCurrent(generation)) {
        setFeedback(copied ? 'copiedLink' : 'copyLinkFailed');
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
          await shareInstagramArtwork({ action, imageUri, sticker, videoUri: stagedClip?.uri, caption: reelCaption });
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
    copyLink,
    send,
    cancel,
    retry: () => setRetryCount((count) => count + 1),
  };
}
