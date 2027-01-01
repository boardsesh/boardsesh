import { vi } from 'vitest';
import type { OpenVideo } from '../../../../modules/video-intake/src/library-contract';
import type { CatalogDb } from '../catalog';
import type { ReviewClip } from '../review';
import { reviewSources } from '../review-sources';
import type { Archive } from '../use-archive';
import { renderScan, reviewOf } from './scan-driver';
import { versionText } from './linked-phone';

export const clip: ReviewClip = {
  id: 'long',
  filmedMs: null,
  durationMs: 420_000,
  addedAt: 1,
  width: 540,
  height: 960,
  bytes: 1000,
  project: {
    boardName: 'kilter',
    layoutId: 8,
    climbUuid: 'a',
    climbName: 'Slab',
    angle: 40,
    isMirror: false,
    tickUuid: null,
    sessionId: null,
  },
  outcome: null,
};

const version = versionText({ durationMs: clip.durationMs });
export const opened = { uri: 'local-asset', durationMs: clip.durationMs, isCopy: false };

export function phone(scanHandle?: string) {
  const row = { id: clip.id, version, link: 'here', libraryLink: 'first', copy: null };
  const db = { getFirstAsync: async () => row } as unknown as CatalogDb;
  const read = (): ReviewClip => ({
    ...clip,
    link: 'here',
    version: row.version,
    sourceRevision: reviewSources(db, [row])(clip.id),
  });
  const release = vi.fn();
  const openVideo = vi.fn(() => ({ opened: Promise.resolve<OpenVideo>({ ...opened, scanHandle }), release }));
  const look = vi.fn(async () => new Set([clip.id]));
  const current = vi.fn(() => true);
  const uri = vi.fn(() => 'local-file');
  const archive = {
    current,
    uri,
    key: 'account',
    openVideo,
    links: { look },
    catalog: { db },
    run: (task: () => unknown) => task(),
  } as unknown as Archive;
  function mount(clips: ReviewClip[] = [read()], outcome: 'try' | 'send' = 'send') {
    const logs = new Map([[clip.id, { source: 'log', outcome } as const]]);
    return renderScan((items: ReviewClip[]) => reviewOf(archive, items, true, logs), { initialProps: clips });
  }
  return { mount, read, row, release, openVideo, current, look, uri, archive };
}
