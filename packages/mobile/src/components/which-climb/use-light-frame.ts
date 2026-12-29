import { useEffect, useState } from 'react';
import { videoGridFrame, type VideoGridFrame } from '../../lib/which-climb/video-grid-frame';
import { canReadVideo, readLightVideo, type LightSource } from './light-video';

export type { LightSource } from './light-video';
type Result = { source: LightSource; atSeconds: number; frame: VideoGridFrame | null };

// An automatic alignment already owns the exact still on screen. Only a hand-aligned
// recording needs another decode. Switching frame or leaving drops the old result.
export function useLightFrame(source: LightSource, atSeconds: number, aligned?: VideoGridFrame) {
  const [result, setResult] = useState<Result>();
  useEffect(() => {
    setResult(undefined);
    if (aligned) {
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let held: VideoGridFrame | undefined;
    void readLightVideo(source, signal, (uri) => videoGridFrame(uri, atSeconds))
      .then((frame) => {
        if (!canReadVideo(source, signal)) {
          frame?.still.release();
          if (!signal.aborted) {
            setResult({ source, atSeconds, frame: null });
          }
          return;
        }
        held = frame;
        setResult({ source, atSeconds, frame: frame ?? null });
      })
      .catch(() => {
        if (!signal.aborted) {
          setResult({ source, atSeconds, frame: null });
        }
      });
    return () => {
      controller.abort();
      held?.still.release();
    };
  }, [source, atSeconds, aligned]);
  return aligned ?? (result?.source === source && result.atSeconds === atSeconds ? result.frame : undefined);
}
