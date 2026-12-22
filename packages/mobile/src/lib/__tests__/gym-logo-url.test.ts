import { describe, it, expect, vi } from 'vitest';

vi.mock('../env', () => ({ BACKEND_URL: 'https://ws.example.com' }));

import { resolveGymLogoUri } from '../gym-logo-url';

describe('resolveGymLogoUri', () => {
  it('prefixes a stored backend path with the backend origin', () => {
    expect(resolveGymLogoUri('/static/gym-logos/a.b.png')).toBe('https://ws.example.com/static/gym-logos/a.b.png');
  });

  it('takes an explicit origin and drops its trailing slash', () => {
    expect(resolveGymLogoUri('/static/gym-logos/a.png?v=1', 'http://localhost:8080/')).toBe(
      'http://localhost:8080/static/gym-logos/a.png?v=1',
    );
  });

  it('passes absolute and protocol-relative URLs through', () => {
    expect(resolveGymLogoUri('https://cdn.example.com/logo.png')).toBe('https://cdn.example.com/logo.png');
    expect(resolveGymLogoUri('//cdn.example.com/logo.png')).toBe('//cdn.example.com/logo.png');
  });

  it('answers null with no logo', () => {
    expect(resolveGymLogoUri(null)).toBeNull();
    expect(resolveGymLogoUri(undefined)).toBeNull();
    expect(resolveGymLogoUri('  ')).toBeNull();
  });
});
