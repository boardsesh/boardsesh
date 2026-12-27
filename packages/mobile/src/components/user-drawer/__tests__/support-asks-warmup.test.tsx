// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

const authState = vi.hoisted(() => ({ isAuthenticated: false }));
const useRememberedDonationLinksAccess = vi.hoisted(() => vi.fn(() => 'checking'));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => authState }));
vi.mock('../../../lib/support-asks', () => ({ useRememberedDonationLinksAccess }));

import { SupportAsksWarmup } from '../SupportAsksWarmup';

beforeEach(() => {
  authState.isAuthenticated = false;
  useRememberedDonationLinksAccess.mockClear();
});

describe('SupportAsksWarmup', () => {
  it('asks ahead of time once signed in, and draws nothing', () => {
    const { container, rerender } = render(<SupportAsksWarmup />);
    expect(useRememberedDonationLinksAccess).not.toHaveBeenCalled();

    authState.isAuthenticated = true;
    rerender(<SupportAsksWarmup />);
    expect(useRememberedDonationLinksAccess).toHaveBeenCalled();
    expect(container.childElementCount).toBe(0);
  });
});
