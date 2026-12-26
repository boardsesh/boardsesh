import { beforeEach, expect, it, vi } from 'vitest';
import { fakeOpenings } from '../../attempts/__tests__/fake-opening';
import { versionText } from '../../attempts/__tests__/linked-phone';
import type { Attempt } from '../../attempts/types';
import type { Archive } from '../../attempts/use-archive';

vi.mock('../kept-videos', () => ({ keptVideos: { sizeOf: () => 48_000_000 } }));
import { openLinkedSend } from '../open-linked-send';

const attempt = { id: 'one', link: 'here', version: versionText() } as Attempt;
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
