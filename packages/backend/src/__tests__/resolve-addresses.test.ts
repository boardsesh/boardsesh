import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { DNS_FAMILY_DEADLINE_MS, resolveAddresses } from '../lib/resolve-addresses';

const { resolve4, resolve6, cancel } = vi.hoisted(() => ({ resolve4: vi.fn(), resolve6: vi.fn(), cancel: vi.fn() }));
vi.mock('node:dns/promises', () => ({
  Resolver: class {
    resolve4 = resolve4;
    resolve6 = resolve6;
    cancel = cancel;
  },
}));

describe('bounded DNS resolution', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
  });
  it('keeps IPv6 answers for a host without A records', async () => {
    resolve4.mockRejectedValue(Object.assign(new Error(), { code: 'ENODATA' }));
    resolve6.mockResolvedValue(['2606:4700:4700::1111']);
    await expect(resolveAddresses('receiver.example')).resolves.toEqual([
      { address: '2606:4700:4700::1111', family: 6 },
    ]);
  });
  it('rejects a partial answer when the other family fails', async () => {
    resolve4.mockResolvedValue(['1.1.1.1']);
    resolve6.mockRejectedValue(new Error('unavailable'));
    await expect(resolveAddresses('receiver.example')).rejects.toThrow('unavailable');
    expect(cancel).toHaveBeenCalled();
  });
  it('cancels the outstanding resolver after five seconds', async () => {
    vi.useFakeTimers();
    resolve4.mockResolvedValue(['1.1.1.1']);
    resolve6.mockImplementation(
      () => new Promise((_, reject) => cancel.mockImplementationOnce(() => reject(new Error('cancelled')))),
    );
    const checked = expect(resolveAddresses('receiver.example')).rejects.toThrow('cancelled');
    await vi.advanceTimersByTimeAsync(5000);
    await checked;
  });

  describe('for a caller that pins the connection (tolerateOneFamily)', () => {
    const tolerant = { tolerateOneFamily: true };
    const dnsError = (code: string) => Object.assign(new Error(code), { code });

    it('keeps the A answers when the AAAA lookup fails, and the other way round', async () => {
      resolve4.mockResolvedValueOnce(['8.8.8.8']);
      resolve6.mockRejectedValueOnce(dnsError('ESERVFAIL'));
      expect(await resolveAddresses('assistant.example', tolerant)).toEqual([{ address: '8.8.8.8', family: 4 }]);

      resolve4.mockRejectedValueOnce(dnsError('ETIMEOUT'));
      resolve6.mockResolvedValueOnce(['2606:4700:4700::1111']);
      expect(await resolveAddresses('assistant.example', tolerant)).toEqual([
        { address: '2606:4700:4700::1111', family: 6 },
      ]);
    });

    it('gives up on a hanging family after its own 2 seconds and keeps the other family', async () => {
      vi.useFakeTimers();
      resolve4.mockResolvedValueOnce(['8.8.8.8']);
      resolve6.mockReturnValueOnce(new Promise<string[]>(() => {}));
      const lookup = resolveAddresses('assistant.example', tolerant);
      await vi.advanceTimersByTimeAsync(DNS_FAMILY_DEADLINE_MS);
      expect(await lookup).toEqual([{ address: '8.8.8.8', family: 4 }]);
      expect(cancel).toHaveBeenCalled();
    });

    it('fails only when neither family answers', async () => {
      resolve4.mockRejectedValueOnce(dnsError('ENOTFOUND'));
      resolve6.mockRejectedValueOnce(dnsError('ENOTFOUND'));
      await expect(resolveAddresses('missing.example', tolerant)).rejects.toThrow('ENOTFOUND');

      resolve4.mockRejectedValueOnce(dnsError('ENODATA'));
      resolve6.mockRejectedValueOnce(dnsError('ENODATA'));
      await expect(resolveAddresses('empty.example', tolerant)).rejects.toThrow('DNS returned no addresses');
    });
  });
});
