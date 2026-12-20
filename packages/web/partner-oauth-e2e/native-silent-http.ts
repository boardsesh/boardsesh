import type { BrowserContext } from '@playwright/test';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createBrotliDecompress, createGunzip, createInflate, constants } from 'node:zlib';
import { Client, ProxyAgent, request, type Dispatcher } from 'undici';
import { createOwnedConnectorRegistry } from './native-silent-connectors';
import { sourceScopedCookies } from './native-silent-cookies';
import { API_HOST } from './stack';

export interface NativeSilentHttpOptions {
  context: Pick<BrowserContext, 'cookies' | 'addCookies'>;
  userAgent: string;
  targetURL: string;
  proxyServer: string;
  certificatePem: string | Buffer;
  signal?: AbortSignal;
}

export interface NativeSilentHttpResponse {
  requestURL: string;
  status: number;
  headers: Dispatcher.ResponseData['headers'];
  bytes: Buffer;
}

function nativeError(code: 'NATIVE_SILENT_ABORT' | 'NATIVE_SILENT_DEADLINE') {
  return Object.assign(new Error('Native silent HTTP operation stopped.'), { code });
}

function domainMatches(host: string, domain: string) {
  return host === domain || (domain.startsWith('.') && `.${host}`.endsWith(domain));
}

function pathMatches(path: string, expected: string) {
  const requestPath = path.endsWith('/') ? path : `${path}/`;
  const expectedPath = expected.endsWith('/') ? expected : `${expected}/`;
  return path === expected || requestPath.startsWith(expectedPath);
}

/** One fixed-policy GET; the caller retains ownership of its browser context. */
export async function captureNativeSilentHttp(options: NativeSilentHttpOptions): Promise<NativeSilentHttpResponse> {
  const began = performance.now();
  const expiresAt = began + 20_000;
  const controller = new AbortController();
  const deadlineError = nativeError('NATIVE_SILENT_DEADLINE');
  const work = new Set<Promise<void>>();
  const streams = new Map<Readable | Writable, () => void>();
  const leases = new Set<Dispatcher>();
  const failures: unknown[] = [];
  let connectorOwner: ReturnType<typeof createOwnedConnectorRegistry> | undefined;
  let iterator: AsyncIterator<Buffer> | undefined;
  let iteratorDone = false;
  let result: NativeSilentHttpResponse | undefined;
  let primary: unknown;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let externalAbort: (() => void) | undefined;
  let cleaningUp = false;

  const recordPromise = (promise: PromiseLike<unknown>) => {
    work.add(
      Promise.resolve(promise).then(
        () => undefined,
        () => undefined,
      ),
    );
  };
  const rememberPrimary = (error: unknown) => {
    primary ??= error;
  };
  let rejectAbort: (reason: unknown) => void = () => undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    rejectAbort = reject;
  });
  void aborted.catch(() => undefined);
  const ownStream = <Stream extends Readable | Writable>(stream: Stream): Stream => {
    if (streams.has(stream)) {
      return stream;
    }
    const guard = () => undefined;
    stream.on('error', guard);
    const closed = new Promise<void>((resolve) => {
      if (stream.closed) {
        resolve();
      } else {
        stream.once('close', resolve);
      }
    });
    streams.set(stream, guard);
    recordPromise(closed);
    if (cleaningUp || controller.signal.aborted) {
      stream.destroy(controller.signal.reason as Error | undefined);
    }
    return stream;
  };
  const onAbort = () => {
    rememberPrimary(controller.signal.reason);
    rejectAbort(controller.signal.reason);
    for (const stream of streams.keys()) {
      stream.destroy(controller.signal.reason as Error | undefined);
    }
  };
  controller.signal.addEventListener('abort', onAbort, { once: true });
  const live = () => {
    if (!controller.signal.aborted && performance.now() >= expiresAt) {
      controller.abort(deadlineError);
    }
    if (controller.signal.aborted || cleaningUp) {
      throw controller.signal.reason ?? deadlineError;
    }
  };
  const wait = <Result>(promise: PromiseLike<Result>) => Promise.race([promise, aborted]);
  const caller = async <Result>(invoke: () => PromiseLike<Result>) => {
    live();
    let promise: Promise<Result>;
    try {
      promise = Promise.resolve(invoke());
    } catch (error) {
      promise = Promise.reject(error);
    }
    // Promise.race observes later rejection, but an issued browser command is
    // caller-owned and is deliberately not joined as helper-owned transport.
    return wait(promise);
  };
  const register = (origin: string | URL, provided: Client.Options, connector?: Client.Options['connect']) => {
    live();
    let connect = connector;
    if (!connect) {
      if (typeof provided.connect !== 'function' || !connectorOwner) {
        throw nativeError('NATIVE_SILENT_ABORT');
      }
      connect = connectorOwner.transparent(provided.connect);
    }
    const dispatcher = new Client(origin, { ...provided, connect });
    leases.add(dispatcher);
    return dispatcher;
  };
  try {
    deadline = setTimeout(() => controller.abort(deadlineError), Math.max(0, expiresAt - performance.now()));
    if (options.signal) {
      externalAbort = () => controller.abort(options.signal?.reason ?? nativeError('NATIVE_SILENT_ABORT'));
      options.signal.addEventListener('abort', externalAbort, { once: true });
      if (options.signal.aborted) {
        externalAbort();
      }
    }
    live();
    const target = new URL(options.targetURL);
    const proxy = new URL(options.proxyServer);
    if (
      target.protocol !== 'https:' ||
      target.hostname !== API_HOST ||
      target.port ||
      target.username ||
      target.password
    ) {
      throw nativeError('NATIVE_SILENT_ABORT');
    }
    if (
      proxy.protocol !== 'http:' ||
      proxy.hostname !== '127.0.0.1' ||
      !proxy.port ||
      proxy.username ||
      proxy.password ||
      proxy.search ||
      proxy.hash
    ) {
      throw nativeError('NATIVE_SILENT_ABORT');
    }
    const cookies = await caller(() => options.context.cookies(options.targetURL));
    const headers: Record<string, string> = {
      'user-agent': options.userAgent,
      accept: '*/*',
      'accept-encoding': 'gzip,deflate,br',
      host: target.host,
    };
    const matching = cookies.filter(
      (cookie) => domainMatches(target.hostname, cookie.domain) && pathMatches(target.pathname, cookie.path),
    );
    if (matching.length) {
      headers.cookie = matching.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ');
    }
    live();
    const remaining = Math.max(1, Math.ceil(expiresAt - performance.now()));
    connectorOwner = createOwnedConnectorRegistry({
      controller,
      expiresAt,
      capturedBudget: remaining,
      proxy,
      deadlineError,
      recordPromise,
      live,
      rememberPrimary,
      getPrimary: () => primary,
      failures,
      isCleaningUp: () => cleaningUp,
    });
    const agent = new ProxyAgent({
      uri: options.proxyServer,
      connections: 1,
      proxyTls: { timeout: remaining },
      requestTls: { ca: options.certificatePem, timeout: remaining },
      clientFactory: (origin, provided) => {
        if (new URL(origin).href !== proxy.href || !connectorOwner) {
          throw nativeError('NATIVE_SILENT_ABORT');
        }
        return register(origin, provided as Client.Options, connectorOwner.plain);
      },
      factory: (origin, provided) => register(origin, provided),
    });
    leases.add(agent);
    live();
    const requestPromise = request(options.targetURL, {
      method: 'GET',
      dispatcher: agent,
      headers,
      signal: controller.signal,
      idempotent: false,
      headersTimeout: remaining,
      bodyTimeout: remaining,
    });
    recordPromise(requestPromise);
    const adopted = requestPromise.then((response) => {
      ownStream(response.body);
      return response;
    });
    recordPromise(adopted);
    const response = await wait(adopted);
    live();
    const received = response.headers['set-cookie'];
    let lines: string[] = [];
    if (Array.isArray(received)) {
      lines = received;
    } else if (typeof received === 'string') {
      lines = [received];
    }
    const updates = sourceScopedCookies(options.targetURL, lines);
    if (updates.length) {
      try {
        await caller(() => options.context.addCookies(updates));
      } catch {
        live();
        const fallback = updates.map((cookie) =>
          caller(() => options.context.addCookies([cookie])).catch(() => undefined),
        );
        await wait(Promise.all(fallback));
      }
    }
    live();
    iterator = response.body[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
    const bodyIterator = iterator;
    let first: IteratorResult<Buffer>;
    do {
      const next = bodyIterator.next();
      recordPromise(next);
      first = await wait(next);
      iteratorDone = first.done === true;
    } while (!first.done && first.value.length === 0);
    const chunks: Buffer[] = [];
    if (!first.done) {
      live();
      const firstChunk = first.value;
      const source = ownStream(
        Readable.from(
          (async function* () {
            try {
              yield firstChunk;
              for (;;) {
                const next = bodyIterator.next();
                recordPromise(next);
                const chunk = await next;
                if (chunk.done) {
                  iteratorDone = true;
                  return;
                }
                yield chunk.value;
              }
            } finally {
              iteratorDone = true;
            }
          })(),
          { objectMode: false },
        ),
      );
      const collector = ownStream(
        new Writable({
          write(chunk: Buffer, _encoding, callback) {
            chunks.push(Buffer.from(chunk));
            callback();
          },
        }),
      );
      const encoding = String(response.headers['content-encoding'] ?? '').toLowerCase();
      let decoder:
        | ReturnType<typeof createGunzip>
        | ReturnType<typeof createInflate>
        | ReturnType<typeof createBrotliDecompress>
        | undefined;
      if (encoding === 'gzip' || encoding === 'x-gzip') {
        decoder = ownStream(createGunzip({ flush: constants.Z_SYNC_FLUSH, finishFlush: constants.Z_SYNC_FLUSH }));
      } else if (encoding === 'deflate') {
        decoder = ownStream(createInflate());
      } else if (encoding === 'br') {
        decoder = ownStream(
          createBrotliDecompress({
            flush: constants.BROTLI_OPERATION_FLUSH,
            finishFlush: constants.BROTLI_OPERATION_FLUSH,
          }),
        );
      }
      if (decoder) {
        live();
      }
      let pipelinePromise: Promise<void>;
      if (decoder) {
        pipelinePromise = pipeline(source, decoder, collector, { signal: controller.signal });
      } else {
        pipelinePromise = pipeline(source, collector, { signal: controller.signal });
      }
      recordPromise(pipelinePromise);
      await wait(pipelinePromise);
    }
    live();
    if (Array.isArray(response.headers.location)) {
      throw nativeError('NATIVE_SILENT_ABORT');
    }
    result = {
      requestURL: options.targetURL,
      status: response.statusCode,
      headers: response.headers,
      bytes: Buffer.concat(chunks),
    };
  } catch (error) {
    rememberPrimary(error);
    controller.abort(primary);
  } finally {
    clearTimeout(deadline);
    if (externalAbort) {
      options.signal?.removeEventListener('abort', externalAbort);
    }
    cleaningUp = true;
    connectorOwner?.destroy(primary);
    for (const stream of streams.keys()) {
      stream.destroy(primary as Error | undefined);
    }
    if (iterator && !iteratorDone) {
      const bodyIterator = iterator;
      recordPromise(Promise.resolve().then(() => bodyIterator.return?.()));
    }
    const destruction = [...leases].map(async (dispatcher) => {
      try {
        await dispatcher.destroy(primary as Error | null);
      } catch (error) {
        failures.push(error);
      }
    });
    await Promise.all(destruction);
    // Adoption can add a body's close promise while cancellation settles.
    let count = -1;
    while (count !== work.size) {
      count = work.size;
      await Promise.all(work);
    }
    await connectorOwner?.join();
    connectorOwner?.dispose();
    for (const [stream, guard] of streams) {
      stream.off('error', guard);
    }
  }
  if (failures.length) {
    const errors = [...failures];
    if (primary) {
      errors.unshift(primary);
    }
    throw new AggregateError(errors, 'Native silent HTTP cleanup failed.');
  }
  if (primary) {
    throw primary;
  }
  if (!result) {
    throw nativeError('NATIVE_SILENT_ABORT');
  }
  return result;
}
