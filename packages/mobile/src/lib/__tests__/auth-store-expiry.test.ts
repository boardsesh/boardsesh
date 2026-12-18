import { describe, it, expect, vi, type Mock } from 'vitest';

// ── Mock expo-secure-store ──────────────────────────────────────────────
// auth-store imports expo-secure-store, which doesn't exist in Node.
vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn().mockResolvedValue(null),
  setItemAsync: vi.fn().mockResolvedValue(undefined),
  deleteItemAsync: vi.fn().mockResolvedValue(undefined),
}));

describe('isTokenExpiringSoon boundary conditions', () => {
  it('returns false when token expires in 25 hours', async () => {
    const realAuthStore = await vi.importActual<typeof import('../auth-store')>('../auth-store');
    const SecureStore = await import('expo-secure-store');
    const futureDate = new Date(Date.now() + 25 * 60 * 60 * 1000).toISOString();
    (SecureStore.getItemAsync as Mock).mockResolvedValueOnce(futureDate);

    const result = await realAuthStore.isTokenExpiringSoon();

    expect(result).toBe(false);
  });

  it('returns true when token expires in 23 hours', async () => {
    const realAuthStore = await vi.importActual<typeof import('../auth-store')>('../auth-store');
    const SecureStore = await import('expo-secure-store');
    const futureDate = new Date(Date.now() + 23 * 60 * 60 * 1000).toISOString();
    (SecureStore.getItemAsync as Mock).mockResolvedValueOnce(futureDate);

    const result = await realAuthStore.isTokenExpiringSoon();

    expect(result).toBe(true);
  });

  it('returns true when no expiry is stored', async () => {
    const realAuthStore = await vi.importActual<typeof import('../auth-store')>('../auth-store');
    const SecureStore = await import('expo-secure-store');
    (SecureStore.getItemAsync as Mock).mockResolvedValueOnce(null);

    const result = await realAuthStore.isTokenExpiringSoon();

    expect(result).toBe(true);
  });
});
