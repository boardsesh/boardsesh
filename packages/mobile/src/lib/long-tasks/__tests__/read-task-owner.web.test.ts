import { expect, it, vi } from 'vitest';

const browser = vi.hoisted(() => ({ userId: undefined as string | undefined, isCurrent: true }));
vi.mock('../../local-user-id', () => ({ readLocalUserId: async () => browser.userId }));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => browser.isCurrent,
}));

import { readTaskOwner } from '../read-task-owner.web';

it('names the account the browser session confirmed, and nobody while credentials change', async () => {
  expect(await readTaskOwner()).toEqual({ status: 'unsettled' });
  browser.userId = 'alex';
  expect(await readTaskOwner()).toEqual({ status: 'signed-in', userId: 'alex' });
  browser.isCurrent = false;
  expect(await readTaskOwner()).toEqual({ status: 'unsettled' });
});
