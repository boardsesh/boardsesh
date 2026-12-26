import { describe, expect, it } from 'vite-plus/test';
import { clientIpSource } from './helpers/client-ip-source';

describe('clientIpSource', () => {
  it('hands out every address of its network before it repeats one', () => {
    const nextAddress = clientIpSource('203.0');
    const addresses = Array.from({ length: 65_536 }, () => nextAddress());
    expect(new Set(addresses).size).toBe(65_536);
    expect(addresses.every((address) => /^203\.0\.\d{1,3}\.\d{1,3}$/.test(address))).toBe(true);
    expect(nextAddress()).toBe(addresses[0]);
  });
});
