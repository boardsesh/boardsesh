// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

const authState = vi.hoisted(() => ({ isAuthenticated: false }));
const useSupportAsksAllowed = vi.hoisted(() => vi.fn(() => false));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => authState }));
vi.mock('../../../lib/support-asks', () => ({ useSupportAsksAllowed }));

import { SupportAsksWarmup } from '../SupportAsksWarmup';

beforeEach(() => {
  authState.isAuthenticated = false;
  useSupportAsksAllowed.mockClear();
});

describe('SupportAsksWarmup', () => {
  it('asks ahead of time once signed in, and draws nothing', () => {
    const { container, rerender } = render(<SupportAsksWarmup />);
    expect(useSupportAsksAllowed).not.toHaveBeenCalled();

    authState.isAuthenticated = true;
    rerender(<SupportAsksWarmup />);
    expect(useSupportAsksAllowed).toHaveBeenCalled();
    expect(container.childElementCount).toBe(0);
  });
});
