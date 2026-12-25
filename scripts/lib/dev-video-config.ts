/**
 * Pure helpers for `vp run dev:video`: they turn the production Worker config,
 * encoder image and Tailscale certificate into local copies. The production
 * files are only read, so a local run can never change what gets deployed.
 */

type WranglerContainer = { images: { base: { dockerfile: string } } } & Record<string, unknown>;
export type VideoWranglerConfig = {
  main: string;
  vars: Record<string, string>;
  containers: WranglerContainer[];
} & Record<string, unknown>;

/** The production config minus its public route, listening over HTTPS on this machine. */
export function localWranglerConfig(
  production: VideoWranglerConfig,
  options: { origin: string; port: number; main: string; dockerfile: string },
): VideoWranglerConfig {
  const { routes: _routes, ...config } = production;
  return {
    ...config,
    main: options.main,
    vars: { ...config.vars, WORKER_ORIGIN: options.origin },
    containers: config.containers.map((container) => ({
      ...container,
      images: { ...container.images, base: { ...container.images.base, dockerfile: options.dockerfile } },
    })),
    dev: { ip: '0.0.0.0', port: options.port, local_protocol: 'https' },
  };
}

/**
 * The two secrets that the Worker and the backend share, as lines of an env file.
 * Keeps the ones it is given, so clips and links made earlier stay valid.
 */
export function localSecrets(existing: string, create: () => string): string {
  const lines = ['HOSTED_BETA_SERVICE_TOKEN', 'HOSTED_BETA_PLAYBACK_KEY'].map((name) => {
    const kept = new RegExp(`^${name}=\\S{32,}$`, 'm').exec(existing);
    return kept ? kept[0] : `${name}=${create()}`;
  });
  return `${lines.join('\n')}\n`;
}

/**
 * Wrangler points the container's DNS at public resolvers, so a private
 * `*.ts.net` name does not resolve there. Add it to /etc/hosts as root, then
 * drop back to the user the production image runs as.
 */
export function localEncoderDockerfile(production: string, host: { name: string; address: string }): string {
  const user = /^USER (\d+):(\d+)$/m.exec(production);
  const entrypoint = /^ENTRYPOINT (\[.+\])$/m.exec(production);
  if (!user || !entrypoint) {
    throw new Error(
      'infra/video/encoder/Dockerfile no longer has the USER uid:gid and ENTRYPOINT lines dev:video edits',
    );
  }
  if (!/^[a-z0-9.-]+$/.test(host.name) || !/^[0-9.]+$/.test(host.address)) {
    throw new Error('dev:video needs a plain hostname and an IPv4 address');
  }
  const [, uid, gid] = user;
  const command = (JSON.parse(entrypoint[1]) as string[]).join(' ');
  const start = [
    `echo '${host.address} ${host.name}' >> /etc/hosts`,
    `exec setpriv --reuid=${uid} --regid=${gid} --clear-groups ${command}`,
  ].join(' && ');
  return production
    .replace(user[0], 'USER 0:0')
    .replace(entrypoint[0], `ENTRYPOINT ${JSON.stringify(['sh', '-c', start])}`);
}

/** `tailscale cert` with both files on stdout prints the chain and the key together. */
export function splitCertificate(output: string): { certificate: string; key: string } {
  const blocks = output.match(/-----BEGIN ([A-Z ]+)-----[\s\S]+?-----END \1-----/g) ?? [];
  const certificates = blocks.filter((block) => block.startsWith('-----BEGIN CERTIFICATE-----'));
  const keys = blocks.filter((block) => block.includes('PRIVATE KEY-----'));
  if (certificates.length === 0 || keys.length !== 1) {
    throw new Error('tailscale cert did not return a certificate and one key');
  }
  return { certificate: `${certificates.join('\n')}\n`, key: `${keys[0]}\n` };
}
