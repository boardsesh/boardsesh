import { expect, it, onTestFinished, vi } from 'vitest';
import { fixture, project, testCatalog } from '../../../lib/attempts/__tests__/fixtures';
import { fakeLibrary, linked } from '../../../lib/attempts/__tests__/linked-phone';

const files = vi.hoisted(() => new Map<string, string>());
vi.mock('expo-file-system', async () =>
  (await import('../../../lib/attempts/__tests__/fake-files')).fakeFileSystem(files),
);
vi.mock('expo-sqlite', () => ({}));
vi.mock('../../../lib/local-user-id', () => ({}));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: null }));
vi.mock('../../../../modules/video-intake/src/library', async () => ({
  ...(await import('../../../../modules/video-intake/src/library-contract')),
  get videoLibrary() {
    return photos;
  },
}));

import { Archive } from '../../../lib/attempts/archive';
import { archiveReel } from '../archive-reel';
import { linkedDraft, sendDraft } from '../send-draft';

let photos: ReturnType<typeof fakeLibrary>;
const trim = { startMs: 2_000, endMs: 9_000 };
const crop = { focusX: 0.25, focusY: 0.5, zoom: 1.5 };
const edit = { trim, layout: { ...crop, fit: 'fill' as const } };

async function phone() {
  files.clear();
  photos = fakeLibrary();
  const { catalog, db } = await testCatalog();
  const archive = new Archive(
    'me',
    'owner',
    'private',
    catalog,
    () => true,
    async () => db.close(),
  );
  onTestFinished(() => archive.close());
  return archive;
}

async function recording() {
  const archive = await phone();
  const clip = fixture({ bytes: 5, outcome: 'send' });
  await archive.catalog.stage(clip);
  await archive.catalog.setState(clip.id, 'ready');
  const uri = `private/${clip.id}.mp4`;
  files.set(uri, 'movie');
  const [attempt] = await archive.list(project);
  const reel = archiveReel(archive, { attempt, draft: sendDraft(archive, attempt, uri) });
  return { archive, reel, id: clip.id };
}

it('can open again while saving its own trim, then rejects a newer crop', async () => {
  const { archive, reel, id } = await recording();
  expect(await reel.isSame()).toBe(true);
  reel.onTrimCrop(edit);
  expect(await reel.isSame()).toBe(true);
  expect(await archive.links.known(id)).toMatchObject({ ...trim, coverMs: 5_500, crop });
  await archive.update(id, { postId: 'posted-on-boardsesh' });
  expect(await reel.isSame()).toBe(true);
  await archive.update(id, { crop: { ...crop, zoom: 2 } });
  expect(await reel.isSame()).toBe(false);
});

it('does not overwrite a newer selection queued just before Instagram opened', async () => {
  const { archive, reel, id } = await recording();
  expect(await reel.isSame()).toBe(true);
  const newer = archive.update(id, { startMs: 4_000, coverMs: 6_000 });
  reel.onTrimCrop(edit);
  await newer;
  expect(await reel.isSame()).toBe(false);
  const latest = await archive.links.known(id);
  expect(latest).toMatchObject({ startMs: 4_000, endMs: 30_000, coverMs: 6_000 });
  expect(latest?.crop).toBeUndefined();
});

async function fromPhotos() {
  const archive = await phone();
  const original = linked('one');
  photos.videos.set(original.link, original);
  const [saved] = await archive.links.add([original]);
  const id = saved?.id ?? '';
  await archive.finishReview([id], new Map([[id, { project, outcome: 'send' }]]));
  const [attempt] = await archive.list(project);
  const draft = linkedDraft(archive, {
    attempt,
    uri: 'photos.mov',
    bytes: 5_000,
    isSame: () => archive.links.isSame(attempt),
    release: () => {},
  });
  return { archive, reel: archiveReel(archive, { attempt, draft }), id };
}

it('rejects a changed result even when Photos still has the same original', async () => {
  const { archive, reel, id } = await fromPhotos();
  expect(await reel.isSame()).toBe(true);
  await archive.update(id, { outcome: 'try' });
  expect(await reel.isSame()).toBe(false);
  reel.onTrimCrop(edit);
  expect(await reel.isSame()).toBe(false);
  expect(await archive.links.known(id)).toMatchObject({ startMs: 0, endMs: 12_000, outcome: 'try' });
});

it('rejects a Photos edit even with the same length and dimensions', async () => {
  const { reel } = await fromPhotos();
  expect(await reel.isSame()).toBe(true);
  photos.videos.set('ph://one', linked('one', { edited: true }));
  expect(await reel.isSame()).toBe(false);
});

it('retries a failed save on the next opening and saves the trim just once', async () => {
  const { archive, reel, id } = await fromPhotos();
  const write = vi.spyOn(archive, 'edit');
  photos.look.mockRejectedValueOnce(new Error('Temporarily unavailable'));
  reel.onTrimCrop(edit);
  expect(await reel.isSame()).toBe(true);
  expect(write).not.toHaveBeenCalled();
  reel.onTrimCrop(edit);
  expect(await reel.isSame()).toBe(true);
  expect(await archive.links.known(id)).toMatchObject({ ...trim, crop });
  reel.onTrimCrop(edit);
  expect(await reel.isSame()).toBe(true);
  expect(write).toHaveBeenCalledOnce();
});
