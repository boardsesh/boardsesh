import { describe, expect, it } from 'vitest';
import { isAnyDialogOpen, trackOpenDialog } from '../open-dialogs';

describe('open dialogs', () => {
  it('counts each one until its answer comes, a failed one too', async () => {
    expect(isAnyDialogOpen()).toBe(false);
    let answer!: (value: string) => void;
    const first = trackOpenDialog(new Promise<string>((resolve) => (answer = resolve)));
    await expect(trackOpenDialog(Promise.reject(new Error('gone')))).rejects.toThrow('gone');
    expect(isAnyDialogOpen()).toBe(true);
    answer('yes');
    expect(await first).toBe('yes');
    expect(isAnyDialogOpen()).toBe(false);
  });
});
