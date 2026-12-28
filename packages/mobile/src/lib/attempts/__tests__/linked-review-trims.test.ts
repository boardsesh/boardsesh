import { describe, expect, it } from 'vitest';
import { sendEdit } from '../../../components/video-post/send-draft';
import { lostVideos } from '../link-rows';
import { acceptedReadings, readClips } from '../review-groups';
import { project } from './fixtures';
import { linked } from './linked-phone';
import { files, here, library, phone } from './linked-archive';

describe('linked review trims', () => {
  async function imported() {
    const { archive } = await phone();
    const video = linked('one');
    here(video);
    await archive.links.add([video]);
    const [{ id, sourceRevision }] = await archive.reviewClips();
    expect(sourceRevision).toBeDefined();
    const edit = { project, outcome: 'send' as const, trim: { startMs: 2000, endMs: 8000 } };
    const save = () => archive.finishReview([id], new Map([[id, { ...edit, trimRevision: sourceRevision }]]));
    return { archive, id, edit, save, sourceRevision };
  }

  it('keeps an accepted trim for the same local video without copying it', async () => {
    const { archive, save, edit, sourceRevision } = await imported();
    expect((await archive.reviewClips())[0].sourceRevision).toEqual(sourceRevision);
    await save();
    expect(await archive.list(project)).toMatchObject([{ ...edit.trim, link: 'here' }]);
    expect(files.size).toBe(0);
  });

  it.each([false, true])('posts within the verified normal-speed movie (trim selected: %s)', async (useTrim) => {
    const { archive, catalog } = await phone();
    const video = linked('slow', { durationMs: 420_000, edited: true, editedAtMs: 15 });
    here(video);
    await archive.links.add([video]);
    const [clip] = await archive.reviewClips();
    const { id } = clip;
    const lengths = new Map([[id, 60_000]]);
    const readings = readClips([{ ...clip, project, outcome: 'send' }], new Map(), new Map(), undefined, lengths);
    expect(readings[0]).toMatchObject({ playbackMs: 60_000, clip: { durationMs: 420_000 } });
    const trim = { startMs: 3000, endMs: 55_000 };
    const accepted = acceptedReadings(readings, useTrim ? new Map([[id, trim]]) : undefined);
    await archive.finishReview([id], accepted);
    await archive.links.look([id]);
    const [send] = await archive.list(project);
    const expected = useTrim ? trim : { startMs: 0, endMs: 60_000 };
    expect(sendEdit(send).trim).toEqual(expected);
    expect(send).toMatchObject({ durationMs: 60_000, ...expected, version: clip.version });
    library.videos.clear();
    await archive.links.look([id]);
    expect(await lostVideos(catalog.db)).toMatchObject([{ id, durationMs: 420_000 }]);
    const recovered = linked('again', { ...video.version, durationMs: 420_001 });
    here(recovered);
    expect(await archive.links.add([recovered])).toMatchObject([{ id, isBack: true }]);
    const [restored] = await archive.list(project);
    expect(restored).toMatchObject({ durationMs: 60_000, ...expected });
    expect(sendEdit(restored).trim).toEqual(expected);

    library.videos.clear();
    await archive.links.look([id]);
    const changed = linked('again', { ...recovered.version, editedAtMs: 16 });
    here(changed);
    await archive.links.look([id]);
    expect(await archive.list(project)).toMatchObject([{ isResetByEdit: true, startMs: 0 }]);
  });

  it('rejects a changed slow edit before filing even with no trim selected', async () => {
    const { archive, id } = await imported();
    const [clip] = await archive.reviewClips();
    const lengths = new Map([[id, 6000]]);
    const readings = readClips([{ ...clip, project, outcome: 'send' }], new Map(), new Map(), undefined, lengths);
    const accepted = acceptedReadings(readings);
    here(linked('one', { edited: true, editedAtMs: 123 }));
    await expect(archive.finishReview([id], accepted)).rejects.toThrow('Recording changes rolled back');
    expect(await archive.list(project)).toEqual([]);
  });

  it.each(['new asset', 'edit', 'no access', 'bad duration', 'unreadable'])(
    'rejects a stale trim after %s',
    async (cause) => {
      const { archive, save, id, sourceRevision } = await imported();
      if (cause === 'new asset') {
        const other = linked('two');
        here(other);
        library.picked = [{ index: 0, video: other }];
        expect(await archive.links.repair(id, 'job')).toBe('done');
      } else if (cause === 'edit') {
        here(linked('one', { edited: true, editedAtMs: 123 }));
      } else if (cause === 'no access') {
        library.look.mockResolvedValueOnce([{ state: 'access' }]);
      } else if (cause === 'bad duration') {
        here(linked('one', { durationMs: 0 }));
      } else {
        library.look.mockResolvedValueOnce([{ state: 'unreadable' }]);
      }
      const preflight = cause === 'bad duration' || cause === 'unreadable';
      await expect(save()).rejects.toThrow(preflight ? 'The video changed' : 'Recording changes rolled back');
      const [clip] = await archive.reviewClips();
      expect(clip).toMatchObject({ id, outcome: null, project: null });
      if (cause === 'new asset' || cause === 'edit') {
        expect(clip.sourceRevision).not.toBe(sourceRevision);
      }
    },
  );
});
