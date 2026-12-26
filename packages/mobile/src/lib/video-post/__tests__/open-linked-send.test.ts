import { beforeEach, expect, it, vi } from 'vitest';
import { fakeOpenings } from '../../attempts/__tests__/fake-opening';
import { versionText } from '../../attempts/__tests__/linked-phone';
import type { Attempt } from '../../attempts/types';
import { LibraryItem } from '../../attempts/link-version';
import { openLatest } from '../../attempts/open-latest';
import type { Archive } from '../../attempts/use-archive';

vi.mock('../kept-videos', () => ({ keptVideos: { sizeOf: () => 48_000_000 } }));
import { openLinkedSend } from '../open-linked-send';

const attempt = {
  id: 'one',
  link: 'here',
  version: versionText(),
  libraryItem: new LibraryItem('original'),
} as Attempt;
const edited = (editedAtMs: number) => ({ ...attempt, version: versionText({ edited: true, editedAtMs }) });
const latest = vi.fn<() => Promise<Attempt | undefined>>();
let openings: ReturnType<typeof fakeOpenings>;
const open = () =>
  openLinkedSend(
    { openVideo: openings.openVideo, links: { latest } } as unknown as Archive,
    attempt,
    () => {},
    async () => true,
  );
beforeEach(() => {
  openings = fakeOpenings();
  latest.mockReset().mockResolvedValue(attempt);
});

it('gives nothing to whoever stopped it, also when the video was open by then', async () => {
  const answer = Promise.withResolvers<Attempt>();
  latest.mockReturnValue(answer.promise);
  const { opened, release } = open();
  openings.asked[0].opens('file:///photos/one.mov');
  await vi.waitFor(() => expect(latest).toHaveBeenCalled());
  release();
  answer.resolve(attempt);
  await expect(opened).rejects.toMatchObject({ code: 'cancelled' });
  expect(openings.asked[0].release).toHaveBeenCalled();
});

it('opens it once more after an edit during the download, and gives up on one that keeps changing', async () => {
  latest.mockResolvedValue(edited(1));
  const first = open();
  openings.asked[0].opens('file:///photos/before.mov');
  await vi.waitFor(() => expect(openings.asked).toHaveLength(2));
  expect(openings.asked[0].release).toHaveBeenCalled();
  openings.asked[1].opens('file:///photos/after.mov');
  await expect(first.opened).resolves.toMatchObject({ uri: 'file:///photos/after.mov', attempt: edited(1) });

  latest
    .mockResolvedValueOnce(edited(2))
    .mockResolvedValueOnce({ ...attempt, version: versionText({ durationMs: 5 }) });
  const second = open();
  openings.asked[2].opens('file:///photos/one.mov');
  await vi.waitFor(() => expect(openings.asked).toHaveLength(4));
  openings.asked[3].opens('file:///photos/one.mov');
  await expect(second.opened).rejects.toMatchObject({ name: 'VideoChanged' });
  expect(openings.asked[3].release).toHaveBeenCalled();
});

it('is gone when the attempt was removed meanwhile', async () => {
  latest.mockResolvedValue(undefined);
  const { opened } = open();
  openings.asked[0].opens('file:///photos/one.mov');
  await expect(opened).rejects.toMatchObject({ code: 'gone' });
  expect(openings.asked[0].release).toHaveBeenCalled();
});

it('discards the old opening after a relink with identical metadata', async () => {
  latest.mockResolvedValue({ ...attempt, libraryItem: new LibraryItem('replacement') });
  const { opened, release } = open();
  openings.asked[0].opens('file:///photos/original.mov');
  await vi.waitFor(() => expect(openings.asked).toHaveLength(2));
  expect(openings.asked[0].release).toHaveBeenCalled();
  openings.asked[1].opens('file:///photos/replacement.mov');
  await expect(opened).resolves.toMatchObject({ uri: 'file:///photos/replacement.mov' });
  release();
  expect(openings.asked[1].release).toHaveBeenCalled();
});

it('opens a saved comparison with only a version once', async () => {
  const archive = { openVideo: openings.openVideo, links: { latest } } as unknown as Archive;
  const saved = { id: attempt.id, version: attempt.version };
  const { opened, release } = openLatest(
    archive,
    saved,
    () => {},
    async () => true,
  );
  openings.asked[0].opens('file:///photos/original.mov');
  await expect(opened).resolves.toMatchObject({ uri: 'file:///photos/original.mov' });
  expect(openings.asked).toHaveLength(1);
  release();
});
