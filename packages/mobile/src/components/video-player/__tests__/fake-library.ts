import { vi } from 'vitest';

/** What the tests of private attempts set on the phone, and read back from it. */
export const library = {
  archive: null as unknown,
  revision: 0,
  network: { type: 'wifi', details: null } as { type: string; details: null },
  access: { access: 'all', refresh: async () => 'all' },
  rulesAccepted: true,
  reviewed: [] as unknown[],
  plan: vi.fn(),
  remove: vi.fn(),
  /** What the editor saves. */
  edit: {} as object,
};
