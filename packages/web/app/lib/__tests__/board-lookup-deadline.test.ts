// @vitest-environment node
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { it, expect, vi } from 'vite-plus/test';
import { BOARD_LOOKUP_TIMEOUT_MS } from '@boardsesh/shared-schema/board-lookup';
import { boardLookupSignal } from '../board-lookup-deadline';

it('releases completed board request stores after collection', async () => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['--expose-gc', '--import', 'tsx', 'board-lookup-retention.cjs'],
    {
      cwd: fileURLToPath(new URL('./fixtures/', import.meta.url)),
      env: { ...process.env, NODE_OPTIONS: '', NODE_ENV: 'test' },
      timeout: 10000,
    },
  );
  expect(stdout.trim()).toBe('0');
}, 15000);

it('only grants the remaining time to another render of the same board', () => {
  const incoming = new Headers();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  try {
    boardLookupSignal(incoming, 'wall');
    clock.mockReturnValue(100 + BOARD_LOOKUP_TIMEOUT_MS - 12.5);
    boardLookupSignal(incoming, 'wall');
    boardLookupSignal(incoming, 'other');
    boardLookupSignal(new Headers(), 'wall');
    expect(timeout.mock.calls).toEqual([
      [BOARD_LOOKUP_TIMEOUT_MS],
      [13],
      [BOARD_LOOKUP_TIMEOUT_MS],
      [BOARD_LOOKUP_TIMEOUT_MS],
    ]);
    clock.mockReturnValue(100 + BOARD_LOOKUP_TIMEOUT_MS);
    expect(() => boardLookupSignal(incoming, 'wall')).toThrow(expect.objectContaining({ name: 'TimeoutError' }));
    expect(timeout).toHaveBeenCalledTimes(4);
  } finally {
    timeout.mockRestore();
    clock.mockRestore();
  }
});
