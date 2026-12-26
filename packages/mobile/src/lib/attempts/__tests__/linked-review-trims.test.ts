import { describe, expect, it } from 'vitest';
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
