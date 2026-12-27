import { vi } from 'vitest';

/** What the tests of private attempts set on the phone, and read back from it. */
export const library = {
  archive: null as unknown,
  revision: 0,
  network: { type: 'wifi', details: null } as { type: string; details: null },
  /** For a phone that takes its time to say which network it is on. */
  fetchNetwork: null as (() => Promise<object>) | null,
  access: { access: 'all', refresh: async () => 'all' },
  rulesAccepted: true,
  reviewed: [] as unknown[],
  plan: vi.fn(),
  remove: vi.fn(),
  /** What the editor saves. */
  edit: {} as object,
};
