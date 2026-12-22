import { describe, it, expect, vi } from 'vitest';

vi.mock('../env', () => ({ BACKEND_URL: 'https://ws.example.com' }));

import { resolveGymLogoUri } from '../gym-logo-url';

describe('resolveGymLogoUri', () => {
  it('prefixes a stored backend path with the backend origin', () => {
    expect(resolveGymLogoUri('/static/gym-logos/a.b.png')).toBe('https://ws.example.com/static/gym-logos/a.b.png');
  });

  it('keeps the older ?v= form and drops a trailing slash on an explicit origin', () => {
    expect(resolveGymLogoUri('/static/gym-logos/a.png?v=1', 'http://localhost:8080/')).toBe(
      'http://localhost:8080/static/gym-logos/a.png?v=1',
    );
  });

  it('renders nothing for an external, protocol-relative or other-folder URL', () => {
    expect(resolveGymLogoUri('https://cdn.example.com/logo.png')).toBeNull();
    expect(resolveGymLogoUri('//cdn.example.com/static/gym-logos/a.png')).toBeNull();
    expect(resolveGymLogoUri('/static/gym-photos/a.png')).toBeNull();
    expect(resolveGymLogoUri('/static/avatars/a.png')).toBeNull();
  });

  it('renders nothing for a path that leaves the folder or hides behind encoding', () => {
    expect(resolveGymLogoUri('/static/gym-logos/../avatars/a.png')).toBeNull();
    expect(resolveGymLogoUri('/static/gym-logos/sub/a.png')).toBeNull();
    expect(resolveGymLogoUri('/static/gym-logos/%2e%2e/a.png')).toBeNull();
    expect(resolveGymLogoUri('/static/gym-logos/a.png?x=1')).toBeNull();
    expect(resolveGymLogoUri('/static/gym-logos/')).toBeNull();
  });

  it('answers null with no logo', () => {
    expect(resolveGymLogoUri(null)).toBeNull();
    expect(resolveGymLogoUri(undefined)).toBeNull();
    expect(resolveGymLogoUri('  ')).toBeNull();
  });
});
