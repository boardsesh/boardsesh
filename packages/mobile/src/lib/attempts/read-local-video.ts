import type { Archive } from './use-archive';

export type LocalVideoSource = { key: string } & ({ uri: string } | { archive: Archive; id: string });

export function canReadVideo(source: LocalVideoSource, signal: AbortSignal) {
  return !signal.aborted && (!('archive' in source) || source.archive.current());
}

/**
 * Acquire one local lease for one or several moments. An unopened request can be
 * cancelled at once. A temporary file must outlive the player reading it.
 * The caller checks canReadVideo again before displaying the result.
 */
export async function readLocalVideo<Result>(
  source: LocalVideoSource,
  signal: AbortSignal,
  read: (uri: string) => Promise<Result>,
) {
  if (!canReadVideo(source, signal)) {
    return;
  }
  if ('uri' in source) {
    return read(source.uri);
  }
  const opening = source.archive.openVideo(source.id, { network: false });
  let released = false;
  const close = () => {
    if (!released) {
      released = true;
      opening.release();
    }
  };
  signal.addEventListener('abort', close);
  try {
    const { uri } = await opening.opened;
    signal.removeEventListener('abort', close);
    if (canReadVideo(source, signal)) {
      return await read(uri);
    }
  } finally {
    signal.removeEventListener('abort', close);
    close();
  }
}
