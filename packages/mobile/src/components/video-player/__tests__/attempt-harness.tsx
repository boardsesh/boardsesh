import { act, render } from '@testing-library/react';
import { vi } from 'vitest';
import type { VideoLibraryError } from '../../../../modules/video-intake/src/library-contract';
import { library } from './fake-library';
import { sheetExit } from './fake-sheets';
import { settled, startOver } from './watching';
import './attempt-actions-harness';
import { fakeOpenings } from '../../../lib/attempts/__tests__/fake-opening';
import { saved } from '../../../lib/climb-videos/__tests__/saved';
import type { Attempt } from '../../../lib/attempts/types';
import type { ShownVideo } from '../../../lib/climb-videos/shown-video';
import type { Archive } from '../../../lib/attempts/use-archive';
import { becomes, newest, reports } from '../../video-compare/__tests__/fake-video';
import type { TrimAndCropProps } from '../../video-post/TrimAndCrop';
import { openOwnVideos } from '../open-video';
import { attemptPages, fixedVideos, type OwnPage, type OwnVideoList } from '../own-videos';
import { VideoScreen } from '../VideoScreen';

// A private attempt on its page, with the phone's library and everything around it as a stand-in. On top of
// `player-harness`, which `watching` imports.

vi.mock('../../../lib/attempts/use-archive', () => ({
  currentArchive: () => library.archive,
  useArchive: () => library.archive,
  useArchiveRevision: () => library.revision,
}));
vi.mock('../../../lib/attempts/cleanup', () => ({
  planRemoval: (...asked: unknown[]) => library.plan(...asked),
  removeConfirmed: (...asked: unknown[]) => library.remove(...asked),
}));
vi.mock('../../../lib/climb-videos/video-still', () => ({
  openForStill: () => {
    throw new Error('A page with a player never gets a decoder for its picture');
  },
}));
vi.mock('../../../../modules/video-cut/src', () => ({
  isVideoCutAvailable: () => true,
  isVideoEditAvailable: () => library.canCrop,
}));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    fetch: async () => library.fetchNetwork?.() ?? library.network,
    refresh: async () => library.network,
    addEventListener: (hear: (network: object) => void) => {
      hear(library.network);
      return () => {};
    },
  },
}));
vi.mock('../../attempts/use-photo-access', () => ({ usePhotoAccess: () => library.access }));
vi.mock('../../attempts/find-videos', () => ({ askForPhotos: async () => 'all', findVideo: async () => 'done' }));
vi.mock('../../climb-videos/use-post-fates', () => ({
  isPostGone: () => false,
  useIsPosted: (ids: readonly (string | null)[]) => ids.some((id) => id !== null),
}));
vi.mock('../../video-post/use-video-rules', async () => {
  const { useState } = await import('react');
  return {
    useVideoRules: () => {
      const [isOpen, setOpen] = useState(false);
      return {
        rulesAccepted: library.rulesAccepted,
        ask: () => setOpen(true),
        sheet: isOpen ? <button onClick={() => setOpen(false)}>Not now</button> : null,
        isOpen,
      };
    },
  };
});
vi.mock('../../video-post/open-post-video', () => ({
  openPostVideo: (draft: unknown) => library.reviewed.push(draft),
  openClipForInstagram: (_archive: unknown, { id }: Attempt) => library.shared.push(id),
}));
vi.mock('../../../lib/video-post/posted-sends', () => ({ postedSends: async () => new Map(), sendSlot: () => '' }));
vi.mock('../../video-post/send-draft', () => ({
  sendDraft: (_archive: unknown, { id }: Attempt, uri: string) => ({ id, uri }),
  linkedDraft: () => ({}),
}));
// The real editor, all but the page that is drawn from it.
vi.mock('../../video-post/TrimAndCrop', () => ({
  TrimAndCrop: ({ editor, first, mostZoom, hasBars, problem, onCancel, onDone }: TrimAndCropProps) => (
    <div data-testid="editor" data-fit={first.fit} data-bars={hasBars} data-most-zoom={mostZoom}>
      {`${editor.edit.trim.startMs} to ${editor.edit.trim.endMs}`}
      {problem ? <p role="alert">{problem}</p> : null}
      <button onClick={onCancel}>Back to the player</button>
      <button
        onClick={() => {
          const { trim } = library;
          if (trim) {
            editor.move('start', trim.startMs, true);
            editor.move('end', trim.endMs, true);
          }
          onDone(library.layout ?? first);
        }}
      >
        Save
      </button>
    </div>
  ),
}));

export let openings: ReturnType<typeof fakeOpenings>;
/** The attempts as the library has them by now. */
export const known = new Map<string, Attempt>();
export const closed = vi.fn();

/** What the library has about these is something else from now on. The player hears of it with `again()`. */
export function changes(ids: readonly string[], change: Partial<Attempt>) {
  library.revision += 1;
  for (const id of ids) {
    const attempt = known.get(id);
    if (attempt) {
      known.set(id, { ...attempt, ...change });
    }
  }
}

async function edit(id: string, patch: Partial<Attempt>) {
  await library.update?.();
  library.updated.push([id, patch]);
  known.set(id, { ...(known.get(id) as Attempt), ...patch });
}

/** Before every test. */
export function startLibrary() {
  startOver();
  known.clear();
  closed.mockClear();
  sheetExit.waits = null;
  openings = fakeOpenings();
  library.plan.mockReset();
  library.remove.mockReset();
  Object.assign(library, {
    revision: 0,
    network: { type: 'wifi', details: null },
    fetchNetwork: null,
    rulesAccepted: true,
    reviewed: [],
    trim: null,
    layout: null,
    updated: [],
    update: null,
    shared: [],
    download: null,
    canCrop: true,
    canCompare: true,
    logs: [],
    climb: null,
    moved: [],
    move: null,
    attached: [],
    pairs: [],
    picks: [],
    discarded: [],
    pair: null,
    copy: null,
  });
  library.archive = {
    owner: 'alex',
    // As on every phone that can. It is there before anybody connects their storage, and after they disconnect it.
    sync: { enabled: false },
    current: () => true,
    uri: () => null,
    openVideo: openings.openVideo,
    links: {
      latest: async (id: string) => known.get(id),
      known: async (id: string) => known.get(id),
      isSame: async (before: Attempt) => !before.link || before.version === known.get(before.id)?.version,
      stills: { get: async () => null },
    },
    catalog: { byIds: async (ids: string[]) => ids.flatMap((id) => known.get(id) ?? []) },
    run: (work: () => unknown) => work(),
    films: { holdBriefly: () => {}, lend: () => {} },
    list: async ({ boardName, climbUuid, offset }: { boardName: string; climbUuid: string; offset: number }) =>
      [...known.values()].filter((each) => each.boardName === boardName && each.climbUuid === climbUuid).slice(offset),
    extent: async () => ({ count: known.size, angles: [40] }),
    attach: async (ids: string[], log: string | null) => {
      library.attached.push({ ids, log });
      changes(ids, { tickUuid: log });
    },
    download: async (id: string) => library.download?.() ?? `file:///${id}.mp4`,
    update: edit,
    change: async (ids: string[], apply: (id: string) => Promise<void>) => {
      for (const id of ids) {
        await apply(id);
      }
    },
    edit,
  } as unknown as Archive;
}

/** The library as the screen gets it. */
export const archive = () => library.archive as Archive;

/** One that this phone has, and the library too. */
export function has(id: string, changes: Partial<Attempt> = {}): Attempt {
  const attempt = saved(id, { climbName: `Climb ${id}`, ...changes });
  known.set(id, attempt);
  return attempt;
}

const screenOf = (id: string) => <VideoScreen id={id} onClose={() => closed()} />;

export type OpenedWith = { posted?: readonly ShownVideo[]; seeAttempts?: (() => void) | null };

/** Opens the player on these, as a tap in Your videos does. */
export async function openPlayer(attempts: readonly Attempt[], { posted = [], seeAttempts = null }: OpenedWith = {}) {
  const pages: OwnPage[] = posted.map((video) => ({ kind: 'posted', video, seeAttempts: null }));
  return openOwn(fixedVideos('alex', [...pages, ...attemptPages(attempts, seeAttempts)]));
}

/** Opens the player on a list of their own, as a tap on one of their logs does. */
export async function openOwn(own: OwnVideoList) {
  const { app } = await import('./fake-app');
  openOwnVideos({ own });
  const { params } = app.pushed.at(-1) as { params: { id: string } };
  const view = render(screenOf(params.id));
  // The page is a file of its own, which only loads here.
  await act(async () => void (await import('../OwnVideosPager')));
  await settled();
  return {
    ...view,
    again: async () => {
      view.rerender(screenOf(params.id));
      await settled();
    },
  };
}

/** Every time this one was opened, in order. */
export const openingsOf = (id: string) => openings.asked.filter((asked) => asked.id === id);
/** How often each opening of it was let go of. */
export const releases = (id: string) => openingsOf(id).map(({ release }) => release.mock.calls.length);
export const fileOf = (id: string) => `${id}.mp4`;
/** The phone has it, and it loads in its player. */
export async function starts(id: string, seconds = 30) {
  await act(async () =>
    openingsOf(id)
      .at(-1)
      ?.opens(`file:///${fileOf(id)}`),
  );
  await settled();
  becomes(fileOf(id), 'readyToPlay', seconds);
  await settled();
  reports(fileOf(id), newest(fileOf(id)).currentTime);
}
/** It has read all of it, so there is room for the next one. */
export async function hasRead(id: string, seconds = 30) {
  newest(fileOf(id)).bufferedPosition = seconds;
  reports(fileOf(id), newest(fileOf(id)).currentTime);
  await settled();
}
export async function fails(id: string, code: VideoLibraryError['code']) {
  await act(async () => openingsOf(id).at(-1)?.fails(code));
  await settled();
}
