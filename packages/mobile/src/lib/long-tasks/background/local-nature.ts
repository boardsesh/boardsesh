import type { TaskKind } from '@boardsesh/long-tasks';

/**
 * Work that the phone does itself and that sends nothing. `media` reads or writes video. Android runs such work under
 * another kind of service than an upload, so whoever keeps these going with the app away has to know. None of them does
 * that yet: their work stops with its screen, so they are in no `BackgroundKind`.
 */
export const LOCAL_NATURE = {
  'compare-export': 'media',
  'reel-export': 'media',
  'find-tries': 'media',
} as const satisfies Partial<Record<TaskKind, 'media'>>;
