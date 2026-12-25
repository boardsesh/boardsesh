import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { acceptedAvatarUrl, buildStaticAvatarUrl } from '../avatar-url';

describe('buildStaticAvatarUrl', () => {
  it('adds a cache-busting version query param to a static avatar path', () => {
    expect(buildStaticAvatarUrl('user-1.jpg', 'upload-123')).toBe('/static/avatars/user-1.jpg?v=upload-123');
  });

  it('encodes the version value for use in a URL', () => {
    expect(buildStaticAvatarUrl('user-1.jpg', '2026-06-18 10:00')).toBe(
      '/static/avatars/user-1.jpg?v=2026-06-18%2010%3A00',
    );
  });
});

describe('acceptedAvatarUrl', () => {
  const MEDIA = 'https://media.boardsesh.test/';
  const FILE = '11111111-1111-4111-8111-111111111111.jpg';

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    [
      'an upload, as the apps send it back',
      `https://ws.boardsesh.com/static/avatars/${FILE}?v=upload-1&v=1767225600000`,
    ],
    ['an upload on the media host', `https://media.boardsesh.test/avatars/${FILE}?v=upload-1`],
    ['a Google profile photo', 'https://lh3.googleusercontent.com/a/ACg8ocKxYz=s96-c'],
    ['an older Google profile photo', 'https://lh5.googleusercontent.com/-abc/photo.jpg'],
    ['any other picture on that host, because the host is the rule', 'https://lh3.googleusercontent.com/d/abc'],
  ])('takes %s unchanged', (_name, address) => {
    expect(acceptedAvatarUrl(address, MEDIA)).toBe(address);
  });

  it('takes an upload on the address this backend is set up with', () => {
    vi.stubEnv('BACKEND_PUBLIC_URL', 'https://backend.example.test');
    const address = `https://backend.example.test/static/avatars/${FILE}`;
    expect(acceptedAvatarUrl(address, null)).toBe(address);
  });

  it.each([
    ['another host', 'https://pictures.example.com/me.jpg'],
    ['an upload path on another host', `https://pictures.example.com/static/avatars/${FILE}`],
    ['a host that starts like ours', `https://ws.boardsesh.com.example.com/static/avatars/${FILE}`],
    ['a host that starts like Google', 'https://lh3.googleusercontent.com.example.com/a/x'],
    ['another Google host', 'https://drive.googleusercontent.com/a/x'],
    ['Facebook, which nobody signs in with now', 'https://platform-lookaside.fbsbx.com/platform/profilepic/?asid=1'],
    ['another image we store', `https://ws.boardsesh.com/static/gym-photos/${FILE}`],
    ['another page of ours', 'https://ws.boardsesh.com/graphql'],
    ['a path that leaves the avatars', 'https://ws.boardsesh.com/static/avatars/../../graphql'],
    ['http', 'http://lh3.googleusercontent.com/a/x'],
    ['a port', 'https://lh3.googleusercontent.com:8443/a/x'],
    ['a name and password', 'https://name:pass@lh3.googleusercontent.com/a/x'],
    ['no address at all', 'me.jpg'],
  ])('does not take %s', (_name, address) => {
    expect(acceptedAvatarUrl(address, MEDIA)).toBeNull();
  });

  it('counts the length of the address it would save, which can be longer than the one it was given', () => {
    const upload = `https://ws.boardsesh.com/static/avatars/${FILE}?v=`;
    const longest = `${upload}${'a'.repeat(500 - upload.length)}`;
    expect(acceptedAvatarUrl(longest, MEDIA)).toBe(longest);
    expect(acceptedAvatarUrl(`${longest}a`, MEDIA)).toBeNull();
    // Nine characters each once they are read, so far over the limit.
    expect(acceptedAvatarUrl(`${upload}${'岩'.repeat(100)}`, MEDIA)).toBeNull();
  });

  it('gives the address back as it was read, so every app loads the same one', () => {
    expect(acceptedAvatarUrl('https://lh3.googleusercontent.com\\@pictures.example.com/a', MEDIA)).toBe(
      'https://lh3.googleusercontent.com/@pictures.example.com/a',
    );
  });

  it('takes an upload on whatever address a phone uses for a local backend, in development only', () => {
    const address = `http://192.168.1.20:8080/static/avatars/${FILE}`;
    expect(acceptedAvatarUrl(address, null)).toBeNull();

    vi.stubEnv('NODE_ENV', 'development');
    expect(acceptedAvatarUrl(address, null)).toBe(address);
    expect(acceptedAvatarUrl('http://192.168.1.20:8080/me.jpg', null)).toBeNull();
  });
});
