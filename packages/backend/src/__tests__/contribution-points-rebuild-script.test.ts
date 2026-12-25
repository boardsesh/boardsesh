import { describe, expect, it } from 'vite-plus/test';
import { describeRebuildCursor, parseRebuildArgs } from '../scripts/contribution-points-rebuild';

describe('contribution-points-rebuild script arguments', () => {
  it('reads each command and its own flags', () => {
    expect(parseRebuildArgs(['dry-run'])).toEqual({ action: 'dry-run', allowPrimary: false });
    expect(parseRebuildArgs(['dry-run', '--allow-primary'])).toEqual({ action: 'dry-run', allowPrimary: true });
    expect(parseRebuildArgs(['dry-run', '--baseline=/tmp/model.json'])).toEqual({
      action: 'dry-run',
      allowPrimary: false,
      baselinePath: '/tmp/model.json',
    });
    expect(parseRebuildArgs(['start', '--plan-only'])).toEqual({ action: 'start', planOnly: true });
    expect(parseRebuildArgs(['status'])).toEqual({ action: 'status' });
    expect(parseRebuildArgs(['referral-cutoff', 'init'])).toEqual({ action: 'referral-cutoff', subcommand: 'init' });
  });

  it('refuses an unknown command, a flag of another command and a repeated flag', () => {
    expect(() => parseRebuildArgs([])).toThrow(/Usage/);
    expect(() => parseRebuildArgs(['rebuild'])).toThrow(/Usage/);
    expect(() => parseRebuildArgs(['start', '--allow-primary'])).toThrow(/Unknown or repeated/);
    expect(() => parseRebuildArgs(['dry-run', '--allow-primary', '--allow-primary'])).toThrow(/Unknown or repeated/);
    expect(() => parseRebuildArgs(['dry-run', '--baseline=a.json', '--baseline=b.json'])).toThrow(
      /Unknown or repeated/,
    );
    expect(() => parseRebuildArgs(['start', '--baseline=a.json'])).toThrow(/Unknown or repeated/);
    expect(() => parseRebuildArgs(['dry-run', '--baseline='])).toThrow(/needs a file/);
    expect(() => parseRebuildArgs(['referral-cutoff'])).toThrow(/Usage/);
    expect(() => parseRebuildArgs(['referral-cutoff', 'init', 'init'])).toThrow(/Usage/);
    expect(() => parseRebuildArgs(['referral-cutoff', 'advance'])).toThrow(/Usage/);
  });

  it('says where a rebuild stands without printing a position', () => {
    expect(describeRebuildCursor(null)).toMatch(/has not run/);
    expect(describeRebuildCursor({ state: 'requested' })).toMatch(/waiting for `start`/);
    expect(describeRebuildCursor({ state: 'running', phase: 'plan', after: 'user-1' })).toBe(
      'running: plan phase (past a position)',
    );
  });
});
