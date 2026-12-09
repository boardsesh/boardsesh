/// <reference types="node" />

import { channel } from 'node:diagnostics_channel';
import { ClientRequest, createServer, request as httpRequest } from 'node:http';
import https from 'node:https';
import { once } from 'node:events';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { connect, Socket, type AddressInfo } from 'node:net';
import { connect as connectTls, type TLSSocket } from 'node:tls';
import { pathToFileURL } from 'node:url';
import { createCertificate } from '../../../packages/web/e2e/browser-session/certificate';
import type { Edge, EdgeOptions, EdgeTransportObservation } from '../../../packages/web/partner-oauth-e2e/edge';
import {
  withNativeHttpDiagnostics,
  type NativeHttpObservation,
  type PartnerPlaywright,
} from '../../../packages/web/partner-oauth-e2e/http-transport-diagnostics';

const APPROVED_HOST = 'www.boardsesh.test';
type Scenario = 'connect-host' | 'connect-port' | 'upgrade-host';
type EdgeModule = { startEdge: (options: EdgeOptions) => Promise<Edge> };

function readHeaders(socket: Socket): Promise<string> {
  return new Promise((resolve, reject) => {
    let headers = '';
    const cleanup = () => {
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('end', onEnd);
    };
    const onData = (chunk: Buffer) => {
      headers += chunk.toString('utf8');
      if (!headers.includes('\r\n\r\n')) {
        return;
      }
      cleanup();
      resolve(headers);
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onEnd = () => {
      cleanup();
      reject(new Error('The edge closed before sending its response headers'));
    };
    socket.on('data', onData);
    socket.once('error', onError);
    socket.once('end', onEnd);
  });
}

/** Use the browser's real CONNECT -> TLS -> upstream route, not the direct app TLS port. */
async function approvedRequest(edge: Edge, certificate: Buffer, target = '/healthy'): Promise<void> {
  const tunnel = connect({ host: '127.0.0.1', port: Number(new URL(edge.proxyServer).port) });
  let secure: TLSSocket | undefined;
  try {
    await once(tunnel, 'connect');
    const connected = readHeaders(tunnel);
    tunnel.write(`CONNECT ${APPROVED_HOST}:443 HTTP/1.1\r\nHost: ${APPROVED_HOST}:443\r\n\r\n`);
    if (!(await connected).startsWith('HTTP/1.1 200 Connection Established')) {
      throw new Error('The edge refused an approved CONNECT request');
    }
    secure = connectTls({ socket: tunnel, servername: APPROVED_HOST, ca: certificate });
    await once(secure, 'secureConnect');
    const response = new Promise<string>((resolve, reject) => {
      let contents = '';
      secure!.on('data', (chunk: Buffer) => {
        contents += chunk.toString('utf8');
      });
      secure!.once('error', reject);
      secure!.once('end', () => resolve(contents));
    });
    const privateHeaders =
      target === '/healthy' ? '' : 'Cookie: fixture-cookie-secret\r\nAuthorization: Bearer fixture-header-secret\r\n';
    secure.write(`GET ${target} HTTP/1.1\r\nHost: ${APPROVED_HOST}\r\n${privateHeaders}Connection: close\r\n\r\n`);
    const contents = await response;
    const separator = contents.indexOf('\r\n\r\n');
    if (!contents.startsWith('HTTP/1.1 200') || separator < 0 || contents.slice(separator + 4) !== 'healthy') {
      throw new Error('The approved tunnel did not return the upstream response');
    }
  } finally {
    secure?.destroy();
    tunnel.destroy();
  }
}

async function rejectedTlsRequest(edge: Edge): Promise<void> {
  const client = connectTls({ host: '127.0.0.1', port: edge.appPort, servername: APPROVED_HOST });
  let refused = false;
  client.once('error', () => {
    refused = true;
  });
  client.once('secureConnect', () => client.destroy());
  await new Promise<void>((resolve) => client.once('close', () => resolve()));
  if (!refused || !client.destroyed) {
    throw new Error('The untrusted TLS client was not refused and closed');
  }
}

async function nativeHttpFixture(certificateDirectory: string, mode: string | undefined): Promise<void> {
  const observations: NativeHttpObservation[] = [];
  const observer =
    mode === 'default'
      ? undefined
      : (observation: NativeHttpObservation) => {
          observations.push(observation);
          if (mode === 'throw') {
            throw new Error('fixture-observer-secret');
          }
        };
  if (mode === 'fatal' || mode === 'fatal-default') {
    // No ordinary error listener: errorMonitor must leave Node's fatal
    // unhandled-error semantics intact, even when its own sink throws.
    await withNativeHttpDiagnostics(
      'chromium',
      () =>
        new Promise<void>(() => {
          const outgoing = httpRequest({
            hostname: 'api.boardsesh.test',
            path: '/api/auth/oauth2/authorize',
            createConnection: () => new Socket(),
          });
          setImmediate(() =>
            outgoing.emit('error', Object.assign(new Error('fixture-unhandled'), { code: 'ECONNRESET' })),
          );
        }),
      mode === 'fatal-default'
        ? undefined
        : () => {
            throw new Error('fixture-observer-secret');
          },
    );
    return;
  }
  const webRequire = createRequire(new URL('../../../packages/web/package.json', import.meta.url));
  // The web package owns this dependency; the scripts package does not install it.
  const { request } = webRequire('@playwright/test') as PartnerPlaywright;
  const { startEdge } = await import('../../../packages/web/partner-oauth-e2e/edge');
  const certificate = createCertificate(certificateDirectory);
  const edgeObservations: EdgeTransportObservation[] = [];
  const upstream = createServer((_incoming, outgoing) => {
    outgoing.writeHead(302);
    outgoing.end();
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const edge = await startEdge({
    ...certificate,
    upstreams: { 'api.boardsesh.test': (upstream.address() as AddressInfo).port },
    onTransport: (observation) => edgeObservations.push(observation),
  });
  const options = { proxy: { server: edge.proxyServer }, ignoreHTTPSErrors: true };
  const context = await request.newContext(options);
  const strict = await request.newContext({ ...options, ignoreHTTPSErrors: false });
  const target = 'https://api.boardsesh.test/api/auth/oauth2/authorize?code=fixture-query-secret';
  const createdChannel = channel('http.client.request.created');
  const startChannel = channel('http.client.request.start');
  const channelsBefore = { created: createdChannel.hasSubscribers, start: startChannel.hasSubscribers };
  let status = 0;
  let rejected = false;
  let unchangedError = false;
  let afterSettleCount = 0;
  const strictObservations: NativeHttpObservation[] = [];
  const destroyedRequestObservations: NativeHttpObservation[] = [];
  const budgetObservations: NativeHttpObservation[] = [];
  const requestBudgetObservations: NativeHttpObservation[] = [];
  let observedRequest: ClientRequest | undefined;
  const captureRequest = (message: unknown) => {
    if (
      typeof message === 'object' &&
      message !== null &&
      'request' in message &&
      message.request instanceof ClientRequest &&
      message.request.host === 'api.boardsesh.test'
    ) {
      observedRequest = message.request;
    }
  };
  try {
    status = await withNativeHttpDiagnostics(
      'chromium',
      async () => (await context.get(target, { maxRedirects: 0, maxRetries: 0 })).status(),
      observer,
    );
    afterSettleCount = observations.length;
    // Same matching target after seal must not be captured by a stale observer.
    await context.get(target, { maxRedirects: 0, maxRetries: 0 });
    try {
      await withNativeHttpDiagnostics(
        'webkit',
        () => strict.get(target, { maxRedirects: 0, maxRetries: 0 }),
        (observation) => strictObservations.push(observation),
      );
    } catch {
      rejected = true;
    }
    const marker = new Error('fixture-operation-secret');
    try {
      await withNativeHttpDiagnostics('unknown-browser-secret', () => Promise.reject(marker), observer);
    } catch (error) {
      unchangedError = error === marker;
    }
    // Remove the expected marker-only settled observation from the first window.
    if (mode !== 'default') {
      observations.pop();
    }
    await withNativeHttpDiagnostics(
      'chromium',
      () =>
        new Promise<void>((resolve) => {
          // A real Node early-destroy error, before request.socket assignment.
          // The custom inert socket prevents DNS or outbound network access.
          const outgoing = httpRequest({
            hostname: 'api.boardsesh.test',
            path: '/api/auth/oauth2/authorize',
            createConnection: () => new Socket(),
          });
          outgoing.once('error', () => resolve());
          outgoing.destroy();
        }),
      (observation) => destroyedRequestObservations.push(observation),
    );
    createdChannel.subscribe(captureRequest);
    try {
      await withNativeHttpDiagnostics(
        'chromium',
        async () => {
          await context.get(target, { maxRedirects: 0, maxRetries: 0 });
          // Exercise the fixed event budget without sending additional requests.
          for (let index = 0; index < 100; index++) {
            startChannel.publish({ request: observedRequest });
          }
        },
        (observation) => budgetObservations.push(observation),
        true,
      );
      await withNativeHttpDiagnostics(
        'chromium',
        async () => {
          for (let index = 0; index < 5; index++) {
            await context.get(target, { maxRedirects: 0, maxRetries: 0 });
          }
        },
        (observation) => requestBudgetObservations.push(observation),
        false,
      );
    } finally {
      createdChannel.unsubscribe(captureRequest);
    }
  } finally {
    await context.dispose();
    await strict.dispose();
    await edge.close();
    upstream.closeAllConnections();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  }
  process.stdout.write(
    `${JSON.stringify({
      status,
      rejected,
      unchangedError,
      observations,
      strictObservations,
      destroyedRequestObservations,
      budgetObservations,
      requestBudgetObservations,
      edgeObservations,
      afterSettleCount,
      channelsBefore,
      channelsAfter: { created: createdChannel.hasSubscribers, start: startChannel.hasSubscribers },
      closed: true,
    })}\n`,
  );
}

async function main(): Promise<void> {
  const [edgePath, scenarioText, resetMode, certificateDirectory, observationMode] = process.argv.slice(2);
  if (scenarioText === 'native-http' && certificateDirectory) {
    await nativeHttpFixture(certificateDirectory, observationMode);
    return;
  }
  if (
    !edgePath ||
    !certificateDirectory ||
    !scenarioText ||
    !['connect-host', 'connect-port', 'upgrade-host'].includes(scenarioText)
  ) {
    throw new Error('Expected edge module, socket scenario, reset mode and certificate directory');
  }
  const scenario = scenarioText as Scenario;
  if (resetMode !== (scenario === 'upgrade-host' ? 'peer-close' : 'peer-reset')) {
    throw new Error('Unknown fixture reset mode');
  }
  const observe = observationMode === 'capture' || observationMode === 'throw';
  const servers: Array<{
    server: ReturnType<typeof https.createServer>;
    firstTlsError: unknown;
    tlsErrors: number;
    secure: number;
    httpErrors: number;
    serverErrors: number;
  }> = [];
  // Capture real HTTPS servers before the fixture appends its observers. The
  // child owns this temporary wrapper; original listeners still execute normally.
  const originalCreateServer = https.createServer;
  https.createServer = ((...arguments_: Parameters<typeof originalCreateServer>) => {
    const server = originalCreateServer(...arguments_);
    servers.push({
      server,
      firstTlsError: server.listeners('tlsClientError')[0],
      tlsErrors: server.listenerCount('tlsClientError'),
      secure: server.listenerCount('secureConnection'),
      httpErrors: server.listenerCount('clientError'),
      serverErrors: server.listenerCount('error'),
    });
    return server;
  }) as typeof originalCreateServer;
  syncBuiltinESMExports();
  const { startEdge } = (await import(pathToFileURL(edgePath).href)) as EdgeModule;
  const certificate = createCertificate(certificateDirectory);
  const upstream = createServer((_request, response) => response.end('healthy'));
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const upstreamPort = (upstream.address() as AddressInfo).port;
  const observations: EdgeTransportObservation[] = [];
  let resolveTlsFailure = () => {};
  let edge: Edge;
  try {
    edge = await startEdge({
      ...certificate,
      upstreams: { [APPROVED_HOST]: upstreamPort },
      ...(observe
        ? {
            onTransport: (observation: EdgeTransportObservation) => {
              observations.push(observation);
              if (observation.event === 'tls-client-error') {
                resolveTlsFailure();
              }
              if (observationMode === 'throw') {
                throw new Error('fixture-observer-secret');
              }
            },
          }
        : {}),
    });
  } finally {
    https.createServer = originalCreateServer;
    syncBuiltinESMExports();
  }
  const listenerAudits = servers.map(({ server, firstTlsError, tlsErrors, secure, httpErrors, serverErrors }) => ({
    builtInTlsErrorPresent: typeof firstTlsError === 'function',
    builtInTlsErrorFirst: server.listeners('tlsClientError')[0] === firstTlsError,
    tlsErrorsBefore: tlsErrors,
    tlsErrorsAfter: server.listenerCount('tlsClientError'),
    secureBefore: secure,
    secureAfter: server.listenerCount('secureConnection'),
    httpErrorsUnchanged: server.listenerCount('clientError') === httpErrors,
    serverErrorsUnchanged: server.listenerCount('error') === serverErrors,
  }));
  let failedTlsObservations: EdgeTransportObservation[] = [];
  let client: Socket | undefined;
  let protocolRefused = false;
  const clientState: { failure?: NodeJS.ErrnoException } = {};
  try {
    const isUpgrade = scenario === 'upgrade-host';
    client = isUpgrade
      ? connectTls({ host: '127.0.0.1', port: edge.appPort, servername: APPROVED_HOST, ca: certificate.cert })
      : connect({ host: '127.0.0.1', port: Number(new URL(edge.proxyServer).port) });
    // Handle only the fixture client. The real edge socket has no test listener
    // or exception hook, so the old CONNECT implementation exits on peer reset.
    client.on('error', (error: NodeJS.ErrnoException) => {
      clientState.failure = error;
    });
    await once(client, isUpgrade ? 'secureConnect' : 'connect');
    if (isUpgrade) {
      let response = '';
      client.on('data', (chunk: Buffer) => {
        response += chunk.toString('utf8');
      });
      const closed = new Promise<void>((resolve) => client!.once('close', () => resolve()));
      client.write(
        'GET /fixture-upgrade HTTP/1.1\r\nHost: refused.boardsesh.test\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n',
      );
      await closed;
      protocolRefused = response.length === 0;
      if (!protocolRefused) {
        throw new Error('The edge did not refuse the unknown upgrade host');
      }
    } else {
      const reply = readHeaders(client);
      const target = scenario === 'connect-port' ? `${APPROVED_HOST}:80` : 'refused.boardsesh.test:443';
      client.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
      protocolRefused = (await reply).startsWith('HTTP/1.1 403 Forbidden');
      if (!protocolRefused) {
        throw new Error('The edge did not refuse the CONNECT request');
      }
      client.resetAndDestroy();
      // Give the real loopback RST a turn to reach the server's readable half.
      await new Promise<void>((resolve) => setTimeout(resolve, 100));
    }
    if (clientState.failure && clientState.failure.code !== 'ECONNRESET') {
      throw clientState.failure;
    }
    await approvedRequest(edge, certificate.cert);
    if (observe) {
      await approvedRequest(edge, certificate.cert, '/api/auth/oauth2/authorize?code=fixture-query-secret');
      await approvedRequest(edge, certificate.cert, '/fixture-path-secret?access_token=fixture-query-secret');
      const beforeFailure = observations.length;
      const tlsFailureObserved = new Promise<void>((resolve) => {
        resolveTlsFailure = resolve;
      });
      await rejectedTlsRequest(edge);
      await tlsFailureObserved;
      resolveTlsFailure = () => {};
      failedTlsObservations = observations.slice(beforeFailure);
      await approvedRequest(edge, certificate.cert);
    }
  } finally {
    client?.destroy();
    await edge.close();
    if (upstream.listening) {
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  }
  process.stdout.write(
    `${JSON.stringify({
      scenario,
      resetMode,
      protocolRefused,
      healthyStatus: 200,
      closed: true,
      ...(observationMode ? { listenerAudits } : {}),
      ...(observe ? { observations, failedTlsObservations } : {}),
    })}\n`,
  );
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
