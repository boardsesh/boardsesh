import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deliverInvitations, passwordInvitations, type InvitationAccount } from '../invitations';
import {
  checkInvitationDatabase,
  claimInvitation,
  parseInvitationCommand,
} from '../../../scripts/account-email-invitations';

const climber: InvitationAccount = {
  id: 'first',
  email: ' Climber+one@boardsesh.com ',
  hasPassword: true,
  deleted: false,
  proofEmail: null,
  outstandingRequest: false,
  locale: 'en-US',
};
const second = { ...climber, id: 'second', email: 'climber+two@boardsesh.com', locale: 'es' };
const cohort = passwordInvitations([climber, second]);
const approved = new Set(cohort.map(({ key }) => key));

afterEach(() => vi.unstubAllEnvs());

describe('voluntary verification invitations', () => {
  it('uses only the current address and the most recent device language', () => {
    expect(cohort.map(({ message }) => message.to)).toEqual(['climber+one@boardsesh.com', second.email]);
    expect(cohort[1].message.subject).toContain('correo');
    expect(passwordInvitations([{ ...climber, proofEmail: second.email }])).toEqual([cohort[0]]);
    expect(cohort[0].key).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([
    { deleted: true },
    { hasPassword: false },
    { proofEmail: 'climber+one@boardsesh.com' },
    { outstandingRequest: true },
    { email: 'typo' },
    { email: 'former@retired.boardsesh.invalid' },
    { email: 'example@example.com' },
    { email: 'test@example.test' },
  ])('excludes ineligible accounts %j', (changes) => {
    expect(passwordInvitations([{ ...climber, ...changes }])).toEqual([]);
  });

  it('skips a shared mailbox even when the other holder has no password', () => {
    expect(
      passwordInvitations([climber, { ...second, email: 'climber+one@boardsesh.com', hasPassword: false }]),
    ).toEqual([]);
  });

  it('cannot add a new recipient or send changed copy after approval', async () => {
    const send = vi.fn();
    for (const changes of [{ email: 'new@boardsesh.com' }, { id: 'another' }, { locale: 'fr' }]) {
      const eligible = passwordInvitations([{ ...climber, ...changes }]);
      expect(await deliverInvitations(eligible, approved, 1, () => true, send)).toBe(0);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('claims before delivery and resumes without duplicating an uncertain send', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'invitation-test-'));
    const claim = (key: string) => claimInvitation(folder, key);
    const send = vi.fn().mockRejectedValueOnce(new Error('Interrupted')).mockResolvedValue(undefined);
    try {
      await expect(deliverInvitations(cohort, approved, 2, claim, send)).rejects.toThrow('Interrupted');
      expect(send).toHaveBeenCalledTimes(1);
      expect(await deliverInvitations(cohort, approved, 2, claim, send)).toBe(1);
      expect(send).toHaveBeenLastCalledWith(cohort[1].message);
      expect(await deliverInvitations(cohort, approved, 2, claim, send)).toBe(0);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('limits a batch before claiming the next recipient', async () => {
    const claim = vi.fn(() => true);
    const send = vi.fn();
    expect(await deliverInvitations(cohort, approved, 1, claim, send)).toBe(1);
    expect(claim).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledExactlyOnceWith(cohort[0].message);
  });
});

describe('invitation command', () => {
  it('requires a separate explicit bounded send command', () => {
    expect(parseInvitationCommand(['plan'])).toEqual({ mode: 'plan' });
    expect(parseInvitationCommand(['prepare'])).toEqual({ mode: 'prepare' });
    expect(parseInvitationCommand(['send', '--limit', '25'])).toEqual({ mode: 'send', limit: 25 });
    for (const args of [[], ['send'], ['send', '--limit', '0'], ['send', '--limit', '26'], ['plan', 'send']]) {
      expect(() => parseInvitationCommand(args)).toThrow();
    }
  });

  it('refuses the application database and SQL logging', () => {
    const standby = 'postgres://boardsesh_homelab_readonly@localhost:55432/railway?target_session_attrs=standby';
    vi.stubEnv('DEBUG_SQL', undefined);
    vi.stubEnv('DATABASE_URL', standby);
    expect(() => checkInvitationDatabase()).toThrow();
    expect(() => checkInvitationDatabase(standby.replace('standby', 'primary'))).toThrow();
    expect(() => checkInvitationDatabase(standby.replace('boardsesh_homelab_readonly', 'postgres'))).toThrow();
    expect(checkInvitationDatabase(standby)).toBe(standby);
    vi.stubEnv('DEBUG_SQL', 'true');
    expect(() => checkInvitationDatabase(standby)).toThrow();
  });
});
