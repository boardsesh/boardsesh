import { vi } from 'vitest';
import type { ReelShare } from '../use-reel-share';

/** Instagram is there, and nothing has been shared yet. */
export const READY: ReelShare = {
  state: 'ready',
  choices: ['beta', 'text', 'none'],
  choice: 'beta',
  choose: vi.fn(),
  stickerImage: 'beta.png',
  plan: { cut: false, extra: 'none', fit: 'ok' },
  isSharing: false,
  failure: null,
  hasOpened: false,
  share: vi.fn(),
  making: null,
};
