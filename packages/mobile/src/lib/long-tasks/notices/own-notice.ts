import type { TaskKind } from '@boardsesh/long-tasks';
import { cardKinds } from '../background/card-kinds';

/**
 * Whether a kind tells by itself how its work ended, so that the general notice leaves it alone and nobody hears it
 * twice. A kind on the system's card does, and an import always: `adapters/import-run-notices.ts` also says that it needs
 * them, and remembers across a restart what it said.
 */
export const hasOwnNotice = (kind: TaskKind): boolean => kind === 'video-import' || cardKinds.has(kind);
