import { sameWall } from '../../lib/boards/shared-climb';
import type { LitHoldTarget } from '../../lib/which-climb/lit-targets';
import type { Archive } from '../../lib/attempts/use-archive';

export type LightSource = { key: string } & ({ uri: string } | { archive: Archive; id: string });

export function matchesDownload(before: LitHoldTarget, current: LitHoldTarget) {
  const previous = before.rows === null ? before.wall : undefined;
  const next = current.rows === null ? current.wall : undefined;
  return (
    before.generation === current.generation &&
    sameWall(before.board.config, current.board.config) &&
    previous?.uuid === next?.uuid &&
    previous?.version === next?.version
  );
}

export function sameSource(before: LightSource, current: LightSource) {
  return (
    before.key === current.key &&
    ('uri' in before
      ? 'uri' in current && before.uri === current.uri
      : 'archive' in current && before.id === current.id && before.archive === current.archive)
  );
}

export function canReadVideo(source: LightSource, signal: AbortSignal) {
  return !signal.aborted && (!('archive' in source) || source.archive.current());
}

/**
 * Acquire one local lease for one or several moments. An unopened request can be
 * cancelled at once. A temporary file must outlive the player reading it.
 * The caller checks canReadVideo again before displaying the result.
 */
export async function readLightVideo<Result>(
  source: LightSource,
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
