import type { LibraryErrorCode } from '../../../modules/video-intake/src/library-contract';
import type { CloudItem } from './cloud-queue';

export type CloudStage =
  /** `fraction` is null while others go first. */
  { state: 'coming'; fraction: number | null } | { state: 'failed'; code: LibraryErrorCode };

/**
 * What the page of a video that is only in iCloud says, by how it stands in the queue. Null when nobody asked for it.
 * One that waits for Wi-Fi is back at its button, which asks about mobile data. It still comes by itself later.
 */
export function cloudStage(item: CloudItem | null): CloudStage | null {
  switch (item?.state) {
    case 'waiting':
      if (item.hold === null) {
        return { state: 'coming', fraction: null };
      }
      return { state: 'failed', code: item.hold === 'offline' ? 'offline' : 'cloud' };
    case 'fetching':
      return { state: 'coming', fraction: item.fraction ?? 0 };
    case 'failed':
      return { state: 'failed', code: item.code };
    default:
      return null;
  }
}
