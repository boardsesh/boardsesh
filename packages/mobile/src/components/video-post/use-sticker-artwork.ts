import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { InstagramArtworkInput } from '@boardsesh/graphql/operations';
import { useGradeFormat } from '../../hooks/use-grade-format';
import type { ClimbHighlight } from '../../lib/climb-share-target';
import { renderInstagramArtwork } from '../highlight-share/render-artwork';

type Request = { input: InstagramArtworkInput; image: Promise<string>; failed: boolean; stop: () => void };

/** The sticker as the server draws it. Asked for as soon as it is chosen, so it is there when Instagram opens. */
export function useStickerArtwork(target: ClimbHighlight | null, style: 'beta' | 'text' | null, generation: number) {
  const { gradeFormat } = useGradeFormat();
  const input = useMemo<InstagramArtworkInput | null>(
    () => (target && style ? { ...target, gradeFormat, style, branded: true } : null),
    [target, style, gradeFormat],
  );
  const request = useRef<Request | null>(null);
  const [drawn, setDrawn] = useState<{ input: InstagramArtworkInput; image: string | null } | null>(null);

  const ask = useCallback(
    (wanted: InstagramArtworkInput) => {
      const controller = new AbortController();
      const image = renderInstagramArtwork(wanted, generation, controller.signal);
      const asked: Request = { input: wanted, image, failed: false, stop: () => controller.abort() };
      request.current = asked;
      setDrawn(null);
      image.then(
        (png) => {
          if (request.current === asked) {
            setDrawn({ input: wanted, image: png });
          }
        },
        () => {
          asked.failed = true;
          if (request.current === asked) {
            setDrawn({ input: wanted, image: null });
          }
        },
      );
      return image;
    },
    [generation],
  );
  useEffect(() => {
    if (input) {
      void ask(input);
    }
    return () => {
      request.current?.stop();
      request.current = null;
    };
  }, [input, ask]);

  /** The one on its way or already here. One that failed is asked for again. */
  const load = useCallback(() => {
    if (!input) {
      return Promise.reject(new Error('There is no sticker to load'));
    }
    const asked = request.current;
    return asked?.input === input && !asked.failed ? asked.image : ask(input);
  }, [input, ask]);

  // Undefined while it is being drawn, null when that failed.
  return { image: drawn?.input === input ? drawn?.image : undefined, load };
}
