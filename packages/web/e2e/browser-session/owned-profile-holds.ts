import { randomBytes, randomUUID } from 'node:crypto';
import type { EdgeOwnedResponseFailure } from '../../partner-oauth-e2e/edge';
import { heldProfileOperation } from './held-profile-observations';
import {
  OWNED_PROFILE_REQUEST_BYTES,
  isOwnedProfilePurpose,
  profileRequestFingerprint,
  profileRequestSubject,
  type ProfileRequestMetadata,
  type ProfileSubject,
  type OwnedProfilePurpose,
} from './owned-profile-identity';
import { APP_ORIGIN, WS_HOST } from './stack';

export type OwnedProfileFailure =
  | EdgeOwnedResponseFailure
  | 'duplicate-fingerprint'
  | 'duplicate-registration'
  | 'unmatched-request'
  | 'unregistered-late-request'
  | 'request-limit'
  | 'request-metadata'
  | 'body-limit'
  | 'group-body-limit'
  | 'child-limit'
  | 'upstream-status'
  | 'early-release'
  | 'incomplete-delivery';
export interface OwnedProfileStatus {
  state: 'open' | 'sealed' | 'releasing' | 'delivered' | 'failed';
  failure: OwnedProfileFailure | null;
  registered: number;
  arrivals: number;
  paired: number;
  profileHolding: number;
  wireFinished: number;
  responseEnded: number;
  verified: number;
  uploadsEnded: number;
  uploadedBytes: number;
  responseBytes: number;
}
export interface ProfileResponseLease {
  readonly signal: AbortSignal;
  requestBytes(chunk: Buffer): void;
  requestEnded(): void;
  acceptBytes(bytes: number): boolean;
  completed(status: number): Promise<boolean>;
  failed(failure: EdgeOwnedResponseFailure): void;
  finished(): void;
  started(): void;
  trackResponse(task: Promise<void>): void;
  closed(side: 'upstream' | 'browser'): void;
  classification(): Promise<'member' | 'outside' | 'failed'>;
}
function gate() {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
interface Candidate {
  readonly metadata: ProfileRequestMetadata;
  readonly beforeSeal: boolean;
  readonly abort: AbortController;
  readonly upload: ReturnType<typeof gate>;
  readonly chunks: Buffer[];
  bytes: number;
  responseBytes: number;
  fingerprint: string | undefined;
  fullFingerprint: string | undefined;
  browserVerified: boolean;
  operation: 'get-profile' | 'other';
  outside: boolean;
  uploaded: boolean;
  responseEnded: boolean;
  status: number | undefined;
  wireFinished: boolean;
  bound: boolean;
  upstreamClosed: boolean;
  browserClosed: boolean;
  readonly transport: ReturnType<typeof gate>;
  readonly responses: Promise<void>[];
}
interface Group {
  readonly subject: ProfileSubject;
  readonly purpose: OwnedProfilePurpose;
  readonly key: string;
  readonly candidates: Candidate[];
  readonly fingerprints: Map<string, Candidate>;
  readonly registrations: Map<string, number>;
  readonly registrationIds: Set<number>;
  readonly emission: ReturnType<typeof gate>;
  state: OwnedProfileStatus['state'];
  failure: OwnedProfileFailure | null;
  responseBytes: number;
  releaseRequested: boolean;
  delivered: boolean;
  cancellation: Promise<void> | undefined;
  closing: boolean;
  readonly operations: Set<Promise<boolean>>;
}
const DEFAULT_LIMITS = { children: 64, responseBytes: 8 * 1024 * 1024, groupBytes: 32 * 1024 * 1024 };

/** Transparent selector + unique original-browser/wire fingerprint reconciliation. */
export class OwnedProfileHolds {
  private readonly groups = new Map<string, Group>();
  constructor(private readonly limits = DEFAULT_LIMITS) {}

  arm(subject: ProfileSubject, purpose: OwnedProfilePurpose): { id: string; key: string } | undefined {
    if (!isOwnedProfilePurpose(purpose)) {
      return undefined;
    }
    for (const group of this.groups.values()) {
      if (group.subject.userId === subject.userId && group.subject.sessionId === subject.sessionId) {
        return undefined;
      }
    }
    const id = randomUUID();
    const key = randomBytes(32).toString('base64url');
    this.groups.set(id, {
      subject,
      purpose,
      key,
      candidates: [],
      fingerprints: new Map(),
      registrations: new Map(),
      registrationIds: new Set(),
      emission: gate(),
      state: 'open',
      failure: null,
      responseBytes: 0,
      releaseRequested: false,
      delivered: false,
      cancellation: undefined,
      closing: false,
      operations: new Set(),
    });
    return { id, key };
  }

  register(id: string, fingerprint: string, originalId: number): boolean {
    const group = this.groups.get(id);
    if (
      !group ||
      group.state !== 'open' ||
      group.closing ||
      group.failure ||
      !/^[a-f0-9]{64}$/.test(fingerprint) ||
      !Number.isSafeInteger(originalId) ||
      originalId < 1 ||
      originalId > this.limits.children
    ) {
      return false;
    }
    if (group.registrations.has(fingerprint) || group.registrationIds.has(originalId)) {
      this.fail(group, 'duplicate-registration');
      return false;
    }
    if (group.registrations.size >= this.limits.children) {
      this.fail(group, 'child-limit');
      return false;
    }
    group.registrations.set(fingerprint, originalId);
    group.registrationIds.add(originalId);
    return true;
  }

  reserve(metadata: ProfileRequestMetadata): ProfileResponseLease | undefined {
    if (metadata.method !== 'POST' || metadata.url !== `https://${WS_HOST}/graphql` || metadata.origin !== APP_ORIGIN) {
      return undefined;
    }
    const subject = profileRequestSubject(metadata.authorization);
    if (!subject) {
      return undefined;
    }
    const group = [...this.groups.values()].find(
      (candidate) =>
        !candidate.delivered &&
        !candidate.closing &&
        candidate.subject.userId === subject.userId &&
        candidate.subject.sessionId === subject.sessionId,
    );
    if (!group || group.failure || group.closing) {
      return undefined;
    }
    const candidate: Candidate = {
      metadata,
      beforeSeal: group.state === 'open',
      abort: new AbortController(),
      upload: gate(),
      chunks: [],
      bytes: 0,
      responseBytes: 0,
      fingerprint: undefined,
      fullFingerprint: undefined,
      browserVerified: false,
      operation: 'other',
      outside: false,
      uploaded: false,
      responseEnded: false,
      status: undefined,
      wireFinished: false,
      bound: false,
      upstreamClosed: false,
      browserClosed: false,
      transport: gate(),
      responses: [],
    };
    // This lease and its emission gate exist BEFORE the edge constructs upstream.
    group.candidates.push(candidate);
    if (group.candidates.length > this.limits.children) {
      this.fail(group, 'child-limit');
    }
    return {
      signal: candidate.abort.signal,
      requestBytes: (chunk) => {
        if (candidate.uploaded || candidate.abort.signal.aborted) {
          return;
        }
        candidate.bytes += chunk.length;
        if (candidate.bytes > OWNED_PROFILE_REQUEST_BYTES) {
          this.fail(group, 'request-limit');
          return;
        }
        candidate.chunks.push(Buffer.from(chunk));
      },
      requestEnded: () => {
        if (candidate.uploaded) {
          return;
        }
        candidate.uploaded = true;
        try {
          const body = Buffer.concat(candidate.chunks);
          const fingerprint = profileRequestFingerprint(group.key, metadata, body, 'provisional');
          candidate.fullFingerprint = profileRequestFingerprint(group.key, metadata, body);
          candidate.fingerprint = fingerprint;
          candidate.operation = heldProfileOperation(metadata.method, body.toString('utf8'));
          if (group.fingerprints.has(fingerprint)) {
            this.fail(group, 'duplicate-fingerprint');
          } else {
            // Tombstones remain until group cancellation, through browser completion.
            group.fingerprints.set(fingerprint, candidate);
            if (!candidate.beforeSeal && !group.registrations.has(fingerprint)) {
              candidate.outside = true;
              if (group.purpose === 'cross-account-switch') {
                this.fail(group, 'unregistered-late-request');
              }
            }
          }
        } catch {
          this.fail(group, 'request-metadata');
        } finally {
          candidate.chunks.length = 0;
          candidate.upload.resolve();
        }
      },
      acceptBytes: (bytes) => {
        candidate.responseBytes += bytes;
        group.responseBytes += bytes;
        if (candidate.responseBytes > this.limits.responseBytes) {
          this.fail(group, 'body-limit');
          return false;
        } else if (group.responseBytes > this.limits.groupBytes) {
          this.fail(group, 'group-body-limit');
          return false;
        }
        return !candidate.abort.signal.aborted;
      },
      completed: async (status) => {
        // Upstream END is recorded independently of upload completion.
        candidate.responseEnded = true;
        candidate.status = status;
        await candidate.upload.promise;
        if (candidate.outside) {
          return true;
        }
        if (group.failure || candidate.abort.signal.aborted) {
          return false;
        }
        if (candidate.operation === 'get-profile' && status !== 200) {
          this.fail(group, 'upstream-status');
          return false;
        }
        await group.emission.promise;
        return !candidate.abort.signal.aborted;
      },
      failed: (failure) => {
        this.fail(group, failure);
        candidate.upload.resolve();
      },
      finished: () => {
        if (!candidate.outside && group.releaseRequested && !group.failure) {
          candidate.wireFinished = true;
        }
      },
      started: () => {
        candidate.bound = true;
      },
      trackResponse: (task) => {
        const observed = task.catch(() => this.fail(group, 'upstream-response-error'));
        candidate.responses.push(observed);
      },
      closed: (side) => {
        if (side === 'upstream') {
          candidate.upstreamClosed = true;
        } else {
          candidate.browserClosed = true;
        }
        if (candidate.upstreamClosed && candidate.browserClosed) {
          candidate.transport.resolve();
        }
      },
      classification: async () => {
        await candidate.upload.promise;
        if (candidate.abort.signal.aborted || !candidate.uploaded) {
          return 'failed';
        }
        if (candidate.outside) {
          return 'outside';
        }
        return group.failure ? 'failed' : 'member';
      },
    };
  }

  status(id: string): OwnedProfileStatus | undefined {
    const group = this.groups.get(id);
    if (!group) {
      return undefined;
    }
    const paired = group.candidates.filter(
      (candidate) => candidate.fingerprint && group.registrations.has(candidate.fingerprint) && !candidate.outside,
    );
    return {
      state: group.state,
      failure: group.failure,
      registered: group.registrations.size,
      arrivals: group.candidates.length,
      paired: paired.length,
      profileHolding: paired.filter(
        (candidate) =>
          candidate.uploaded &&
          candidate.responseEnded &&
          candidate.status === 200 &&
          candidate.operation === 'get-profile' &&
          !group.releaseRequested,
      ).length,
      wireFinished: paired.filter((candidate) => candidate.wireFinished).length,
      responseEnded: group.candidates.filter((candidate) => candidate.responseEnded).length,
      verified: paired.filter((candidate) => candidate.browserVerified).length,
      uploadsEnded: group.candidates.filter((candidate) => candidate.uploaded).length,
      uploadedBytes: group.candidates.reduce((total, candidate) => total + candidate.bytes, 0),
      responseBytes: group.responseBytes,
    };
  }

  seal(id: string): boolean {
    const group = this.groups.get(id);
    if (!group || group.failure || group.closing) {
      return false;
    }
    if (group.state === 'open') {
      group.state = 'sealed';
    }
    return true;
  }

  async release(id: string): Promise<boolean> {
    const group = this.groups.get(id);
    if (!group || group.failure || group.closing) {
      return false;
    }
    const operation = this.releaseGroup(group, id);
    group.operations.add(operation);
    return operation;
  }

  private async releaseGroup(group: Group, id: string): Promise<boolean> {
    if (group.releaseRequested) {
      return true;
    }
    if (group.state !== 'sealed') {
      this.fail(group, 'early-release');
      return false;
    }
    // Include every pre-seal header lease, even if no fingerprint exists yet.
    await Promise.all(
      group.candidates.filter((candidate) => candidate.beforeSeal).map((candidate) => candidate.upload.promise),
    );
    if (group.failure || group.closing) {
      return false;
    }
    if (
      group.candidates.some(
        (candidate) =>
          candidate.beforeSeal && (!candidate.fingerprint || !group.registrations.has(candidate.fingerprint)),
      )
    ) {
      this.fail(group, 'unmatched-request');
      return false;
    }
    if (!this.status(id)?.profileHolding) {
      this.fail(group, 'early-release');
      return false;
    }
    group.releaseRequested = true;
    group.state = 'releasing';
    group.emission.resolve();
    return true;
  }

  verify(id: string, provisional: string, full: string, originalId: number): boolean {
    const group = this.groups.get(id);
    if (!group || group.failure || group.closing) {
      return false;
    }
    const candidate = group.fingerprints.get(provisional);
    if (!candidate || group.registrations.get(provisional) !== originalId || candidate.fullFingerprint !== full) {
      this.fail(group, 'incomplete-delivery');
      return false;
    }
    candidate.browserVerified = true;
    return true;
  }

  async delivered(id: string): Promise<boolean> {
    const group = this.groups.get(id);
    if (!group) {
      return false;
    }
    if (group.closing) {
      return false;
    }
    const operation = this.deliverGroup(group, id);
    group.operations.add(operation);
    return operation;
  }

  private async deliverGroup(group: Group, id: string): Promise<boolean> {
    // A post-seal prefix must be classified before declaring causality proved.
    for (;;) {
      const candidates = [...group.candidates];
      await Promise.all(candidates.map((candidate) => candidate.upload.promise));
      if (group.failure || group.closing) {
        return false;
      }
      if (candidates.length === group.candidates.length) {
        break;
      }
    }
    const snapshot = this.status(id);
    if (
      !group ||
      !snapshot ||
      group.failure ||
      !group.releaseRequested ||
      !snapshot.registered ||
      snapshot.paired !== snapshot.registered ||
      snapshot.wireFinished !== snapshot.registered ||
      snapshot.verified !== snapshot.registered
    ) {
      return false;
    }
    group.delivered = true;
    group.state = 'delivered';
    return true;
  }

  cancel(id: string): Promise<void> {
    const group = this.groups.get(id);
    if (!group) {
      return Promise.resolve();
    }
    group.closing = true;
    group.cancellation ??= (async () => {
      group.emission.resolve();
      for (const candidate of group.candidates) {
        candidate.chunks.length = 0;
        if (!candidate.wireFinished) {
          candidate.abort.abort();
        }
        candidate.upload.resolve();
      }
      // Abort is a request, not a terminal receipt. Keep the group until every
      // selected upload, real transport and started response consumer settles.
      await Promise.all(
        group.candidates.map(async (candidate) => {
          await candidate.transport.promise;
          await candidate.upload.promise;
          await Promise.all(candidate.responses);
        }),
      );
      await Promise.all(group.operations);
      this.groups.delete(id);
    })();
    return group.cancellation;
  }
  async cancelAll(): Promise<void> {
    await Promise.all([...this.groups.keys()].map(async (id) => this.cancel(id)));
  }
  get size(): number {
    return this.groups.size;
  }

  private fail(group: Group, failure: OwnedProfileFailure): void {
    if (group.failure) {
      return;
    }
    group.failure = failure;
    group.state = 'failed';
    group.emission.resolve();
    for (const candidate of group.candidates) {
      candidate.upload.resolve();
      if (!candidate.outside && !candidate.wireFinished) {
        candidate.abort.abort();
      }
    }
  }
}
