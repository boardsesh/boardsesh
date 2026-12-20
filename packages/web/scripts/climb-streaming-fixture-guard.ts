/** Separate pure guards so fixture writes cannot be enabled by a loopback URL alone. */
export type FixtureEnvironment = Record<string, string | undefined>;
export type FixtureContainer = {
  Id: string;
  Config: { Image: string };
  State: { Running: boolean };
  NetworkSettings: { Ports: Record<string, { HostIp: string; HostPort: string }[] | null> };
};

export function assertIsolatedFixtureEnvironment(environment: FixtureEnvironment) {
  if (!['1', 'true'].includes(environment.CI ?? '') || environment.PUBLIC_CLIMB_ISOLATED_FIXTURE !== '1') {
    throw new Error('Fixture writes require CI and the explicit isolated public-climb fixture gate');
  }
  const containerId = environment.PUBLIC_CLIMB_FIXTURE_CONTAINER;
  if (!containerId || !/^[0-9a-f]{64}$/.test(containerId)) {
    throw new Error('Pass the harness-owned database container ID');
  }
  const configured = environment.DATABASE_URL;
  if (!configured) {
    throw new Error('Missing isolated DATABASE_URL');
  }
  const databaseUrl = new URL(configured);
  if (databaseUrl.hostname !== '127.0.0.1' || !databaseUrl.port || databaseUrl.pathname !== '/main') {
    throw new Error('Fixture writes require the harness loopback database and explicit port');
  }
  for (const key of ['ADMIN_DATABASE_URL', 'WEB_DATABASE_URL', 'READ_REPLICA_URL']) {
    if (environment[key] && environment[key] !== configured) {
      throw new Error(`${key} must be unset or match the isolated database`);
    }
  }
  return { containerId, port: databaseUrl.port };
}

export function assertFixtureContainer(container: FixtureContainer, expected: { containerId: string; port: string }) {
  const bindings = container.NetworkSettings.Ports['5432/tcp'];
  if (
    container.Id !== expected.containerId ||
    !container.State.Running ||
    !/^ghcr\.io\/boardsesh\/boardsesh-dev-db@sha256:[0-9a-f]{64}$/.test(container.Config.Image) ||
    !bindings?.some((binding) => binding.HostIp === '127.0.0.1' && binding.HostPort === expected.port)
  ) {
    throw new Error('DATABASE_URL does not match the running, digest-pinned harness database container');
  }
}
