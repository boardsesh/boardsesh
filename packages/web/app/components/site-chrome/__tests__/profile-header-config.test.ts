import { describe, expect, it } from 'vite-plus/test';
import { getProfileHeaderConfig } from '../profile-header-config';

const t = (key: string) => `t:${key}`;

describe('getProfileHeaderConfig', () => {
  it('gives the root profile a back bar to home', () => {
    expect(getProfileHeaderConfig('/profile/user-2', t)).toEqual({
      userId: 'user-2',
      title: 't:header.profile',
      backUrl: '/',
      isRoot: true,
    });
  });

  it('titles a child page and points it back at the profile', () => {
    expect(getProfileHeaderConfig('/profile/user-2/statistics', t)).toEqual({
      userId: 'user-2',
      title: 't:header.statistics',
      backUrl: '/profile/user-2',
      isRoot: false,
    });
    expect(getProfileHeaderConfig('/profile/user-2/unknown', t)?.title).toBe('t:header.profile');
  });

  it('gives a shared month the plain header, not a back bar to a profile that may be private', () => {
    expect(getProfileHeaderConfig('/profile/user-2/recap/2026-11', t)).toBeNull();
  });

  it('leaves every other page to the plain header', () => {
    expect(getProfileHeaderConfig('/profile', t)).toBeNull();
    expect(getProfileHeaderConfig('/settings', t)).toBeNull();
    expect(getProfileHeaderConfig('/', t)).toBeNull();
  });
});
