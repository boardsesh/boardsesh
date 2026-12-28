import { useEffect, useState } from 'react';
import type { Archive } from '../../lib/attempts/use-archive';
import { videoGridFrame, type VideoGridFrame } from '../../lib/which-climb/video-grid-frame';

export type LightSource = { key: string } & ({ uri: string } | { archive: Archive; id: string });

type Result = { source: LightSource; atSeconds: number; frame: VideoGridFrame | null };

// Keep a Photos link open only until the frame is decoded. Never fetch a cloud
// video for detection. Switching frame or leaving invalidates the old result.
export function useLightFrame(source: LightSource, atSeconds: number) {
  const [result, setResult] = useState<Result>();
  useEffect(() => {
    let current = true;
    let decoding = false;
    let held: VideoGridFrame | undefined;
    let opening: ReturnType<Archive['openVideo']> | undefined;
    const close = () => {
      opening?.release();
      opening = undefined;
    };
    const load = async () => {
      try {
        let uri: string;
        if ('archive' in source) {
          if (!source.archive.current()) {
            throw new Error('Closed archive');
          }
          opening = source.archive.openVideo(source.id, { network: false });
          uri = (await opening.opened).uri;
          if (!current || !source.archive.current()) {
            return;
          }
        } else {
          uri = source.uri;
        }
        // A resolved lease must outlive the player using its temporary file.
        decoding = true;
        const frame = await videoGridFrame(uri, atSeconds);
        if (!current || ('archive' in source && !source.archive.current())) {
          frame.still.release();
          return;
        }
        held = frame;
        setResult({ source, atSeconds, frame });
      } catch {
        if (current) {
          setResult({ source, atSeconds, frame: null });
        }
      } finally {
        close();
      }
    };
    setResult(undefined);
    void load();
    return () => {
      current = false;
      if (!decoding) {
        close();
      }
      held?.still.release();
    };
  }, [source, atSeconds]);
  return result?.source === source && result.atSeconds === atSeconds ? result.frame : undefined;
}
