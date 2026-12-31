import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountEmailRequiredFor, accountEmailSignupFrom, accountEmailSignupRequired } from '../account-email-policy';

const from = '2026-12-31T15:00:00Z';
const environment = { ACCOUNT_EMAIL_VERIFICATION: 'optional', ACCOUNT_EMAIL_SIGNUP_REQUIRED_FROM: from };
const atCutover = new Date(from);
const before = new Date(atCutover.getTime() - 1);

void test('only accounts created at or after the fixed UTC instant need proof during invitations', () => {
  assert.equal(accountEmailSignupFrom(environment), atCutover.getTime());
  assert.equal(accountEmailRequiredFor(before, environment), false);
  assert.equal(accountEmailRequiredFor(atCutover, environment), true);
  const precise = { ...environment, ACCOUNT_EMAIL_SIGNUP_REQUIRED_FROM: '2026-12-31T15:00:00.001Z' };
  assert.equal(accountEmailRequiredFor(atCutover, precise), false);
  assert.equal(accountEmailRequiredFor(new Date(atCutover.getTime() + 1), precise), true);
  assert.equal(
    accountEmailSignupRequired({ ...environment, ACCOUNT_EMAIL_SIGNUP_REQUIRED_FROM: '2099-12-01T00:00:00Z' }),
    false,
  );
  assert.equal(
    accountEmailSignupRequired({ ...environment, ACCOUNT_EMAIL_SIGNUP_REQUIRED_FROM: '2000-01-01T00:00:00Z' }),
    true,
  );
});

void test('existing optional, drain, legacy and full enforcement behavior is preserved', () => {
  assert.equal(accountEmailRequiredFor(atCutover, { ACCOUNT_EMAIL_VERIFICATION: 'optional' }), false);
  for (const mode of ['drain', 'legacy', 'required']) {
    const settings = { ...environment, ACCOUNT_EMAIL_VERIFICATION: mode };
    assert.equal(accountEmailSignupFrom(settings), undefined);
    assert.equal(accountEmailRequiredFor(before, settings), mode === 'required');
    assert.equal(accountEmailRequiredFor(atCutover, settings), mode === 'required');
  }
});

void test('malformed settings or invalid account timestamps cannot silently skip the check', () => {
  for (const invalid of ['', 'yes', '2026-10-01', '2026-10-01T01:00:00', '2026-02-30T00:00:00Z']) {
    assert.throws(() =>
      accountEmailRequiredFor(atCutover, { ...environment, ACCOUNT_EMAIL_SIGNUP_REQUIRED_FROM: invalid }),
    );
  }
  assert.throws(() => accountEmailRequiredFor(new Date(NaN), environment));
  assert.throws(() => accountEmailRequiredFor(before, { ACCOUNT_EMAIL_VERIFICATION: 'typo' }));
});
