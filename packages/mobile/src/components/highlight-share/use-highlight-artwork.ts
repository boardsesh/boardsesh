import {
  CREATE_INSTAGRAM_ARTWORK,
  type CreateInstagramArtworkMutation,
  type CreateInstagramArtworkMutationVariables,
  type InstagramArtworkInput,
  type InstagramArtworkStyle,
} from '@boardsesh/graphql/operations';
import { setImageAsync } from 'expo-clipboard';
import { launchImageLibraryAsync } from 'expo-image-picker';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useGradeFormat } from '../../hooks/use-grade-format';
import type { HighlightTarget } from '../../hooks/use-highlight-share';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { getHttpClient } from '../../lib/graphql/client';
import { isInstagramAvailable, shareInstagramArtwork } from '../../lib/instagram-share';
import { trackPickedClip, validateShareImage, withTemporaryShareImage } from '../../lib/temporary-share-image';

type Action = 'story' | 'reel' | 'save' | 'copySticker';
type Feedback = 'copiedSticker' | 'copyStickerFailed' | 'saved' | 'invalidClip' | 'failed' | 'saveFailed';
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
  style: InstagramArtworkStyle,
  crew: boolean,
  onOpened: () => void,
) {
  const { gradeFormat } = useGradeFormat();
  const [available, setAvailable] = useState<{ story: boolean; reel: boolean }>();
  const [preview, setPreview] = useState<Preview>();
  const [retryCount, setRetryCount] = useState(0);
  const [busy, setBusy] = useState<Action>();
  const [feedback, setFeedback] = useState<Feedback>();
  const flight = useRef<AbortController | null>(null);
  const input = useMemo<InstagramArtworkInput>(
    () => ({
      ...(target.kind === 'session'
        ? { kind: target.kind, id: target.id, crew: target.scope === 'crew' || (target.scope === 'both' && crew) }
        : target),
      gradeFormat,
      style,
      branded: true,
    }),
    [target, style, gradeFormat, crew],
  );

  const cancel = useCallback(() => {
    flight.current?.abort();
    flight.current = null;
  }, []);

  useEffect(() => {
    void Promise.all([isInstagramAvailable('story'), isInstagramAvailable('reel')]).then(([story, reel]) =>
      setAvailable({ story, reel }),
    );
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setFeedback(undefined);
    setPreview(undefined);
    setBusy(undefined);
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
  async function send(action: Action) {
    const sticker = style !== 'card';
    if (!image || flight.current || !isAuthCredentialGenerationCurrent(generation)) {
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
    let releaseClip: ReturnType<typeof trackPickedClip>;
    let handedOff = false;
    try {
      let videoUri: string | undefined;
      if (action === 'reel') {
        const result = await launchImageLibraryAsync({ mediaTypes: ['videos'], videoMaxDuration: 60 });
        if (result.canceled) {
          return;
        }
        const [clip] = result.assets;
        if (!clip) {
          return;
        }
        releaseClip = trackPickedClip(clip.uri, generation);
        if (!current()) {
          return;
        }
        if (
          (clip.duration != null && (clip.duration < 3000 || clip.duration > 60_000)) ||
          (clip.fileSize != null && clip.fileSize > 50 * 1024 * 1024)
        ) {
          setFeedback('invalidClip');
          return;
        }
        videoUri = clip.uri;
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
          await shareInstagramArtwork({ action, imageUri, sticker, videoUri });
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
      releaseClip?.(handedOff);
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
    send,
    cancel,
    retry: () => setRetryCount((count) => count + 1),
  };
}
