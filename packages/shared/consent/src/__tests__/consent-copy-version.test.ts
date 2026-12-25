import { describe, expect, it, vi } from 'vitest';
import {
  CONSENT_COPY_VERSION,
  CONSENT_VERSION,
  isSameConsentRecord,
  WATCH_DETAIL_COPY_VERSION,
  type ConsentRecord,
  type DeviceConsentRecord,
} from '../consent-record';
import { createConsentSyncCoordinator } from '../consent-sync';
import {
  parsePendingConsentDecision,
  type ConsentSyncInput,
  type PendingConsentDecision,
} from '../pending-consent-decision';

const ACCOUNT = 'account-a';
const accountAnswer = (analytics: ConsentRecord['analytics']): ConsentRecord => ({
  analytics,
  version: CONSENT_VERSION,
  source: 'ios',
  decidedAt: '2026-12-25T10:00:00.000Z',
});

function device(stored: PendingConsentDecision | null = null, initialRecord: DeviceConsentRecord | null = null) {
  const sent: ConsentSyncInput[] = [];
  const pending: (PendingConsentDecision | null)[] = [];
  const local: (DeviceConsentRecord | null)[] = [];
  let reachable = true;
  const coordinator = createConsentSyncCoordinator({
    initialRecord,
    readAccountConsent: async () => null,
    writeAccountConsent: async (_accountId, input) => {
      if (!reachable) {
        throw new Error('no signal');
      }
      sent.push(input);
      return accountAnswer(input.analytics);
    },
    persistLocalConsent: (record) => void local.push(record),
    // Through JSON, as both clients store it.
    persistPendingDecision: async (_accountId, decision) => void pending.push(JSON.parse(JSON.stringify(decision))),
    loadPendingDecision: async () => stored,
    onError: vi.fn(),
  });
  coordinator.setAccount(ACCOUNT);
  return { coordinator, sent, pending, local, lose: () => (reachable = false) };
}

describe('the text an Allow answered', () => {
  it('goes to the account with the Allow, and is gone from the device once it is there', async () => {
    const { coordinator, sent, local } = device();
    await coordinator.decide('granted', 'ios', CONSENT_COPY_VERSION);
    expect(sent).toEqual([
      {
        analytics: 'granted',
        version: CONSENT_VERSION,
        source: 'ios',
        basedOnDecidedAt: null,
        copyVersion: CONSENT_COPY_VERSION,
      },
    ]);
    expect(local.at(-1)).not.toHaveProperty('copyVersion');
  });

  it('is left out where the screen did not show it', async () => {
    const { coordinator, sent } = device();
    await coordinator.decide('granted', 'web');
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty('copyVersion');
  });

  it('never goes with a No thanks, which an older server must take too', async () => {
    const { coordinator, sent, local } = device();
    await coordinator.decide('denied', 'ios', CONSENT_COPY_VERSION);
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty('copyVersion');
    expect(local[0]).not.toHaveProperty('copyVersion');
  });

  it('survives a restart without signal', async () => {
    const before = device();
    before.lose();
    await before.coordinator.decide('granted', 'ios', CONSENT_COPY_VERSION);
    const stored = parsePendingConsentDecision(before.pending.at(-1));

    const after = device(stored);
    await after.coordinator.sync();
    expect(after.sent).toMatchObject([{ analytics: 'granted', copyVersion: CONSENT_COPY_VERSION }]);
  });

  it('is on the device again after a restart, for as long as the account does not have it', async () => {
    const stored = {
      record: { ...accountAnswer('granted'), copyVersion: CONSENT_COPY_VERSION },
      basedOnDecidedAt: null,
    };
    const { coordinator, local, lose } = device(stored);
    lose();
    await coordinator.sync();
    const unconfirmed = { ownerAccountId: ACCOUNT, basedOnDecidedAt: null, copyVersion: CONSENT_COPY_VERSION };
    expect(coordinator.getSnapshot()).toMatchObject({ pending: true, record: unconfirmed });
    expect(local.at(-1)).toMatchObject(unconfirmed);
  });

  it('comes back with a write that got lost altogether', async () => {
    const unconfirmed: DeviceConsentRecord = {
      ...accountAnswer('granted'),
      ownerAccountId: ACCOUNT,
      basedOnDecidedAt: null,
      copyVersion: CONSENT_COPY_VERSION,
    };
    const { coordinator, sent } = device(null, unconfirmed);
    await coordinator.sync();
    expect(sent).toMatchObject([{ conditional: true, copyVersion: CONSENT_COPY_VERSION }]);
  });

  it.each(['2', 0, -1, 1.5, null, Number.NaN])('that we cannot read counts as the oldest: %s', (copyVersion) => {
    const parsed = parsePendingConsentDecision({
      record: { ...accountAnswer('granted'), copyVersion },
      basedOnDecidedAt: null,
    });
    expect(parsed?.record.analytics).toBe('granted');
    expect(parsed?.record).not.toHaveProperty('copyVersion');
  });

  it('does not make it another answer, for the cookie of the website that leaves it out', () => {
    const answer = accountAnswer('granted');
    expect(isSameConsentRecord({ ...answer, copyVersion: CONSENT_COPY_VERSION }, answer)).toBe(true);
  });

  it('now names how you watch videos', () => {
    expect(CONSENT_COPY_VERSION).toBeGreaterThanOrEqual(WATCH_DETAIL_COPY_VERSION);
    // Nobody is asked again for it.
    expect(CONSENT_VERSION).toBe(1);
  });
});
