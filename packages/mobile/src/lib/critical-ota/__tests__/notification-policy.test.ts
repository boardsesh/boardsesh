import { describe, expect, it } from 'vitest';
import { allowsCriticalOtaNotification } from '../notification-policy';

const ready = {
  enabled: true,
  focused: true,
  active: true,
  launchReady: true,
  sessionId: null,
  platform: 'ios',
  development: false,
  updatesEnabled: true,
  context: {
    channel: 'production',
    branch: 'production',
    runtimeVersion: 'a'.repeat(40),
    updateId: null,
    isEmbeddedLaunch: true,
  },
};

describe('critical OTA notification presentation', () => {
  it('allows stable native builds, including an older embedded launch', () => {
    expect(allowsCriticalOtaNotification(ready)).toBe(true);
    expect(allowsCriticalOtaNotification({ ...ready, context: { ...ready.context, branch: null } })).toBe(true);
  });
  it.each(['pr-123', 'pr-beta', 'pr-staging'])('never redirects %s away from its chosen track', (branch) => {
    expect(allowsCriticalOtaNotification({ ...ready, context: { ...ready.context, branch } })).toBe(false);
  });
  it.each([
    { enabled: false },
    { focused: false },
    { active: false },
    { launchReady: false },
    { sessionId: 'climbing-session' },
    { platform: 'web' },
    { development: true },
    { updatesEnabled: false },
  ])('waits through onboarding, session, foreground and native readiness gates: %o', (override) => {
    expect(allowsCriticalOtaNotification({ ...ready, ...override })).toBe(false);
  });
  it('suppresses unknown runtime or non-production binaries', () => {
    expect(allowsCriticalOtaNotification({ ...ready, context: { ...ready.context, runtimeVersion: null } })).toBe(
      false,
    );
    expect(allowsCriticalOtaNotification({ ...ready, context: { ...ready.context, channel: 'preview' } })).toBe(false);
  });
});
