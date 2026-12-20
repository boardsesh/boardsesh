import { describe, expect, it } from 'vite-plus/test';
import {
  assertFixtureContainer,
  assertIsolatedFixtureEnvironment,
  type FixtureContainer,
} from '../../scripts/climb-streaming-fixture-guard';

const environment = {
  CI: 'true',
  PUBLIC_CLIMB_ISOLATED_FIXTURE: '1',
  PUBLIC_CLIMB_FIXTURE_CONTAINER: 'a'.repeat(64),
  DATABASE_URL: 'postgresql://postgres:password@127.0.0.1:54321/main',
};
const container: FixtureContainer = {
  Id: environment.PUBLIC_CLIMB_FIXTURE_CONTAINER,
  Config: { Image: `ghcr.io/boardsesh/boardsesh-dev-db@sha256:${'b'.repeat(64)}` },
  State: { Running: true },
  NetworkSettings: { Ports: { '5432/tcp': [{ HostIp: '127.0.0.1', HostPort: '54321' }] } },
};

describe('isolated streaming fixture write gate', () => {
  it.each([
    { CI: '' },
    { PUBLIC_CLIMB_ISOLATED_FIXTURE: '' },
    { PUBLIC_CLIMB_FIXTURE_CONTAINER: '' },
    { DATABASE_URL: 'postgresql://postgres:password@database.example.com:54321/main' },
    { DATABASE_URL: 'postgresql://postgres:password@127.0.0.1:54321/production' },
    { WEB_DATABASE_URL: 'postgresql://postgres:password@127.0.0.1:55432/main' },
  ])('refuses writes when an isolation requirement is absent: %j', (override) => {
    expect(() => assertIsolatedFixtureEnvironment({ ...environment, ...override })).toThrow();
  });
  it('accepts only the attested digest-pinned running container and exact loopback port', () => {
    const expected = assertIsolatedFixtureEnvironment(environment);
    expect(() => assertFixtureContainer(container, expected)).not.toThrow();
    for (const modified of [
      { ...container, Id: 'c'.repeat(64) },
      { ...container, State: { Running: false } },
      { ...container, Config: { Image: 'postgres:latest' } },
      { ...container, NetworkSettings: { Ports: { '5432/tcp': [{ HostIp: '0.0.0.0', HostPort: '54321' }] } } },
      { ...container, NetworkSettings: { Ports: { '5432/tcp': [{ HostIp: '127.0.0.1', HostPort: '54322' }] } } },
    ]) {
      expect(() => assertFixtureContainer(modified, expected)).toThrow();
    }
  });
});
