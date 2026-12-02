import { describe, expect, it, vi } from 'vite-plus/test';

const { answers } = vi.hoisted(() => ({
  answers: {
    v4: vi.fn<(hostname: string) => Promise<string[]>>(),
    v6: vi.fn<(hostname: string) => Promise<string[]>>(),
  },
}));
vi.mock('node:dns/promises', () => ({
  Resolver: class {
    resolve4 = answers.v4;
    resolve6 = answers.v6;
    cancel() {}
  },
}));
import { resolveAddresses } from '../resolve-addresses';

const dnsError = (code: string) => Object.assign(new Error(code), { code });

describe('resolveAddresses', () => {
  it('keeps the A answers when the AAAA lookup fails, and the other way round', async () => {
    answers.v4.mockResolvedValueOnce(['8.8.8.8']);
    answers.v6.mockRejectedValueOnce(dnsError('ESERVFAIL'));
    expect(await resolveAddresses('assistant.example')).toEqual([{ address: '8.8.8.8', family: 4 }]);

    answers.v4.mockRejectedValueOnce(dnsError('ETIMEOUT'));
    answers.v6.mockResolvedValueOnce(['2606:4700:4700::1111']);
    expect(await resolveAddresses('assistant.example')).toEqual([{ address: '2606:4700:4700::1111', family: 6 }]);
  });

  it('fails only when neither family answers', async () => {
    answers.v4.mockRejectedValueOnce(dnsError('ENOTFOUND'));
    answers.v6.mockRejectedValueOnce(dnsError('ENOTFOUND'));
    await expect(resolveAddresses('missing.example')).rejects.toThrow('ENOTFOUND');

    answers.v4.mockRejectedValueOnce(dnsError('ENODATA'));
    answers.v6.mockRejectedValueOnce(dnsError('ENODATA'));
    await expect(resolveAddresses('empty.example')).rejects.toThrow('DNS returned no addresses');
  });
});
