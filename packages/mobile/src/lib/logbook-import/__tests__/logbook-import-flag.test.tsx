// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ flag: undefined as boolean | string | undefined }));
vi.mock('../../../providers/feature-flags-provider', () => ({ useFeatureFlag: () => mocks.flag }));

import { LogbookImportFlagSync, isLogbookImportOnboardingLive } from '../logbook-import-flag';

describe('LogbookImportFlagSync', () => {
  it('publishes the flag as it changes and reads off once it unmounts', () => {
    expect(isLogbookImportOnboardingLive()).toBe(false);
    mocks.flag = true;
    const { rerender, unmount } = render(<LogbookImportFlagSync />);
    expect(isLogbookImportOnboardingLive()).toBe(true);
    mocks.flag = false;
    rerender(<LogbookImportFlagSync />);
    expect(isLogbookImportOnboardingLive()).toBe(false);
    mocks.flag = true;
    rerender(<LogbookImportFlagSync />);
    expect(isLogbookImportOnboardingLive()).toBe(true);
    unmount();
    expect(isLogbookImportOnboardingLive()).toBe(false);
  });

  it('treats anything but true as off', () => {
    mocks.flag = 'true';
    const { unmount } = render(<LogbookImportFlagSync />);
    expect(isLogbookImportOnboardingLive()).toBe(false);
    unmount();
  });
});
