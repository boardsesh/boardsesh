import { requireOptionalNativeModule } from 'expo-modules-core';

/**
 * Why a join did not happen. Android reports a refused prompt, a hotspot out of
 * range and a wrong password the same way (`not-found`); iOS tells a refusal
 * apart (`user-denied`) and rejects a malformed password up front.
 */
export type WifiJoinErrorCode = 'user-denied' | 'not-found' | 'timeout' | 'unsupported' | 'wrong-password' | 'failed';

export type WifiJoinOptions = {
  ssid: string;
  /** Empty or omitted for an open network. WPA2 passwords are 8 to 63 characters. */
  passphrase?: string;
  timeoutMs: number;
  /**
   * The device's address on its own network, e.g. WLED's `4.3.2.1`. On iOS the
   * join only counts once the phone's Wi-Fi has an address on the same /24.
   * The hotspot transport binds its Wi-Fi-only socket to that local address.
   */
  hostIp: string;
};

export type WifiJoinResult = { joined: true } | { joined: false; error: WifiJoinErrorCode };

/** What a pinned hotspot request ends with: an HTTP answer, or why there was none. */
export type HotspotResponse = { status: number; body: string } | { error: 'unavailable' | 'timeout' | 'cancelled' };
export type HotspotRequestOptions = {
  url: string;
  method?: 'GET' | 'POST';
  body?: string;
  contentType?: string;
  accept?: string;
  timeoutMs: number;
  signal?: AbortSignal;
};
export type HotspotUploadOptions = {
  url: string;
  fileUri: string;
  /** The multipart form field, `update` for WLED. */
  field: string;
  timeoutMs: number;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
};
type NativeRequest = Omit<HotspotRequestOptions, 'signal'> & { id: string };
type NativeUpload = Omit<HotspotUploadOptions, 'signal' | 'onProgress'> & { id: string };
type NativeResponse = { status?: number; body?: string; error?: string };

type WifiJoinNativeModule = {
  join(
    ssid: string,
    passphrase: string | null,
    timeoutMs: number,
    hostIp: string,
  ): Promise<{ joined: boolean; error?: string }>;
  release(): Promise<void>;
  isJoined(): boolean;
  /** iOS only: requests pinned to the phone's own address on the joined hotspot. */
  reserveRequest?(): string | null;
  request?(options: NativeRequest): Promise<NativeResponse>;
  upload?(options: NativeUpload): Promise<NativeResponse>;
  cancelRequest?(id: string): void;
  addListener?(
    event: 'onUploadProgress',
    listener: (payload: { id: string; fraction: number }) => void,
  ): { remove(): void };
};

const ERROR_CODES: readonly WifiJoinErrorCode[] = [
  'user-denied',
  'not-found',
  'timeout',
  'unsupported',
  'wrong-password',
  'failed',
];
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 120_000;

// Optional resolution keeps binaries built before this module, and Expo Go,
// working: every call then reports `unsupported` and the owner joins by hand.
const nativeModule = requireOptionalNativeModule<WifiJoinNativeModule>('WifiJoin');

function invalidOptions({ ssid, passphrase, hostIp }: WifiJoinOptions): WifiJoinErrorCode | null {
  const ssidBytes = new TextEncoder().encode(ssid).length;
  if (ssidBytes === 0 || ssidBytes > 32 || !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostIp)) {
    return 'failed';
  }
  if (passphrase && (passphrase.length < 8 || passphrase.length > 63)) {
    return 'wrong-password';
  }
  return null;
}

/**
 * Asks the OS to join a device's own hotspot and routes this app's requests to
 * it. Android 10+ shows a system prompt and binds the app's process to that
 * network; iOS shows its "Join Wi-Fi network" alert. Always pair with
 * `release()`: a binding left behind cuts the app off from the internet.
 */
export async function join(options: WifiJoinOptions): Promise<WifiJoinResult> {
  if (!nativeModule) {
    return { joined: false, error: 'unsupported' };
  }
  const invalid = invalidOptions(options);
  if (invalid) {
    return { joined: false, error: invalid };
  }
  const timeoutMs = Math.round(Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, options.timeoutMs)));
  try {
    const result = await nativeModule.join(options.ssid, options.passphrase || null, timeoutMs, options.hostIp);
    if (result.joined) {
      return { joined: true };
    }
    const error = ERROR_CODES.find((code) => code === result.error) ?? 'failed';
    return { joined: false, error };
  } catch {
    return { joined: false, error: 'failed' };
  }
}

/** Leaves the hotspot and restores normal routing. Safe to call any number of times. */
export async function release(): Promise<void> {
  if (!nativeModule) {
    return;
  }
  try {
    await nativeModule.release();
  } catch {
    // Releasing is best effort and idempotent; the native side also releases on teardown.
  }
}

/** True while the joined hotspot is up and this app's requests go to it. */
export function isJoined(): boolean {
  if (!nativeModule) {
    return false;
  }
  try {
    return nativeModule.isJoined();
  } catch {
    return false;
  }
}

/** True when this binary pins hotspot requests natively (iOS builds with the transport). */
export function hasPinnedTransport(): boolean {
  return (
    typeof nativeModule?.reserveRequest === 'function' &&
    typeof nativeModule.cancelRequest === 'function' &&
    typeof nativeModule.request === 'function' &&
    typeof nativeModule.upload === 'function'
  );
}

function settle(response: NativeResponse): HotspotResponse {
  if (typeof response.status === 'number' && typeof response.body === 'string') {
    return { status: response.status, body: response.body };
  }
  return { error: response.error === 'timeout' || response.error === 'cancelled' ? response.error : 'unavailable' };
}
async function pinned(
  signal: AbortSignal | undefined,
  run: (id: string) => Promise<NativeResponse> | undefined,
): Promise<HotspotResponse> {
  if (signal?.aborted) {
    return { error: 'cancelled' };
  }
  if (!hasPinnedTransport()) {
    return { error: 'unavailable' };
  }
  let id: string | null | undefined;
  try {
    id = nativeModule?.reserveRequest?.();
  } catch {
    return { error: 'unavailable' };
  }
  if (!id) {
    return { error: 'unavailable' };
  }
  const requestId = id;
  const cancel = () => {
    try {
      nativeModule?.cancelRequest?.(requestId);
    } catch {
      // The native bridge may already be gone during app teardown.
    }
  };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    if (signal?.aborted) {
      return { error: 'cancelled' };
    }
    const pending = run(requestId);
    const result = pending ? settle(await pending) : { error: 'unavailable' as const };
    return signal?.aborted ? { error: 'cancelled' } : result;
  } catch {
    return { error: signal?.aborted ? 'cancelled' : 'unavailable' };
  } finally {
    signal?.removeEventListener('abort', cancel);
    // Also retires a reservation when native argument decoding or file I/O fails.
    cancel();
  }
}

/**
 * iOS: one HTTP request to the hotspot's device over a connection bound to the
 * phone's own address on that hotspot, Wi-Fi only. The request fails when the
 * Wi-Fi source address disappears. Never rejects.
 */
export function hotspotRequest({ signal, ...options }: HotspotRequestOptions): Promise<HotspotResponse> {
  return pinned(signal, (id) => nativeModule?.request?.({ method: 'GET', accept: 'application/json', ...options, id }));
}

/** iOS: WLED's /update form upload over the same pinned connection, with progress. Never rejects. */
export async function hotspotUpload({
  signal,
  onProgress,
  ...options
}: HotspotUploadOptions): Promise<HotspotResponse> {
  let ownId: string | null = null;
  let subscription: { remove(): void } | undefined;
  try {
    subscription = onProgress
      ? nativeModule?.addListener?.('onUploadProgress', ({ id, fraction }) => {
          if (id === ownId) {
            onProgress(fraction);
          }
        })
      : undefined;
    return await pinned(signal, (id) => {
      ownId = id;
      return nativeModule?.upload?.({ ...options, id });
    });
  } catch {
    return { error: signal?.aborted ? 'cancelled' : 'unavailable' };
  } finally {
    try {
      subscription?.remove();
    } catch {
      // A disposed event emitter must not replace the completed upload result.
    }
  }
}
