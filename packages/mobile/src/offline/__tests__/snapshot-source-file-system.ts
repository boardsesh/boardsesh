// Import before snapshot-source so its native module sees this fake in place
// of the global expo-file-system stub. It models disk usage, downloaded bytes
// and the download task's lifetime through native teardown.

import { vi } from 'vitest';

export const state = {
  availableDiskSpace: 10_000_000_000, // 10 GB — plenty of headroom by default
  createdDirectories: [] as Array<{
    path: string;
    options?: { intermediates?: boolean; idempotent?: boolean; overwrite?: boolean };
  }>,
  createDirectoryError: null as Error | null,
  downloadCalls: [] as Array<{ url: string; idempotent?: boolean; hasOnProgress: boolean; hasSignal: boolean }>,
  // The DownloadTask arm (issue #4394): which sessionType each call asked for,
  // how many native handles were released, and whether the task resolves the
  // `null` expo returns for a PAUSED transfer (which we never request).
  taskCalls: [] as Array<{
    url: string;
    sessionType?: 'background' | 'foreground';
    hasOnProgress: boolean;
    hasSignal: boolean;
  }>,
  taskReleases: 0,
  // Every detach that landed while the fake's native URLSessionTask pointer was
  // still live — the EXC_BAD_ACCESS window of issue #5297. An explicit
  // `release()` is one way in; Hermes collecting an unreferenced handle is the
  // other, and it runs the same `sharedObjectWillRelease()`.
  releasesDuringNativeTeardown: 0,
  // Simulated Hermes collections that actually found a collectible handle. Not
  // an error on its own — a collection AFTER the pointer drop is exactly what
  // is supposed to happen — but it keeps the GC-window test from passing
  // because nothing was ever collected.
  garbageCollectedTasks: 0,
  // One entry per handle the fake handed out: runs a Hermes collection against
  // it if — and only if — the app no longer references it. Lets a test open the
  // window again on a later turn, not just at the settling tick.
  collectUnreachableTasks: [] as Array<() => void>,
  taskResolvesNull: false,
  /** Overrides the finished file's on-disk size, for the exact decoded-size gate. */
  downloadedFileSize: null as number | null,
  // Byte frames the fake downloader replays into the injected onProgress, in
  // whatever scale a real platform would report (Android: decoded bytes,
  // totalBytes -1).
  downloadProgressFrames: [] as Array<{ bytesWritten: number; totalBytes: number }>,
  downloadError: null as Error | null,
  downloadBytes: new Uint8Array([9, 9, 9, 9]), // non-gzip payload by default
  // When set, readableStream() yields these chunks one read() at a time
  // instead of the whole file in one chunk — for the empty-first-chunk and
  // split-header edge cases the ReadableStream spec allows.
  streamChunks: null as Uint8Array[] | null,
  // When set, the reader rejects instead of yielding bytes — the "can't verify
  // the body at all" path.
  readError: null as Error | null,
  deletedUris: [] as string[],
  // A real in-memory filesystem, not a stub: artifact RETENTION (issue #4310)
  // turns on file existence, sidecar contents, sizes, and mtimes, so a fake
  // where `exists` is always true would prove nothing.
  files: new Map<string, { text: string | null; bytes: Uint8Array; size: number; lastModified: number }>(),
};

// Reachability probe for the fake's garbage-collection model, filled in below
// from the real retention registry. It throws until then so a broken wiring
// fails loudly instead of silently modelling "everything is always retained".
export const reachability = {
  isRetainedByApp: (_task: object): boolean => {
    throw new Error('snapshot-source test: retention probe was never wired to download-task-retention');
  },
};

vi.mock('expo-file-system', () => {
  class FakeDirectory {
    path: string;
    constructor(...parts: unknown[]) {
      this.path = parts.map((part) => (part instanceof FakeDirectory ? part.path : String(part))).join('/');
    }
    create(options?: { intermediates?: boolean; idempotent?: boolean; overwrite?: boolean }) {
      if (state.createDirectoryError) {
        throw state.createDirectoryError;
      }
      state.createdDirectories.push({ path: this.path, options });
    }
    list(): FakeFile[] {
      const prefix = `file://${this.path}/`;
      return [...state.files.keys()].filter((uri) => uri.startsWith(prefix)).map((uri) => new FakeFile(uri));
    }
  }

  class FakeFile {
    uri: string;

    constructor(...parts: unknown[]) {
      const joined = parts
        .map((part) => {
          if (part instanceof FakeDirectory) {
            return part.path;
          }
          if (part instanceof FakeFile) {
            return part.uri.replace('file://', '');
          }
          return String(part);
        })
        .join('/');
      this.uri = joined.startsWith('file://') ? joined : `file://${joined}`;
    }

    get exists() {
      return state.files.has(this.uri);
    }

    get size() {
      return state.files.get(this.uri)?.size ?? 0;
    }

    get lastModified() {
      return state.files.get(this.uri)?.lastModified ?? null;
    }

    get bytes() {
      return state.files.get(this.uri)?.bytes ?? new Uint8Array();
    }

    static downloadFileAsync = vi.fn(
      async (
        url: string,
        destination: FakeFile,
        options?: {
          idempotent?: boolean;
          onProgress?: (data: { bytesWritten: number; totalBytes: number }) => void;
          signal?: AbortSignal;
        },
      ) => {
        state.downloadCalls.push({
          url,
          idempotent: options?.idempotent,
          hasOnProgress: options?.onProgress !== undefined,
          hasSignal: options?.signal !== undefined,
        });
        return runFakeTransfer(destination, options);
      },
    );

    // The DownloadTask arm (issue #4394). Same byte-writing behaviour as
    // downloadFileAsync so every existing assertion holds under either
    // strategy; what differs is what the transport records.
    static createDownloadTask = vi.fn(
      (
        url: string,
        destination: FakeFile,
        options?: {
          sessionType?: 'background' | 'foreground';
          onProgress?: (data: { bytesWritten: number; totalBytes: number }) => void;
          signal?: AbortSignal;
        },
      ) => {
        // Generic transfer record retained for the assertions below that do not
        // care which expo API moved the bytes. The task-specific record beside
        // it pins session type and handle lifecycle.
        state.downloadCalls.push({
          url,
          idempotent: true,
          hasOnProgress: options?.onProgress !== undefined,
          hasSignal: options?.signal !== undefined,
        });
        state.taskCalls.push({
          url,
          sessionType: options?.sessionType,
          hasOnProgress: options?.onProgress !== undefined,
          hasSignal: options?.signal !== undefined,
        });
        // Models the iOS SharedObject lifecycle that issue #5297 crashed on.
        // `downloadAsync()` settles from `didFinishDownloadingTo`, but the
        // native object only drops its URLSessionTask pointer later, from a
        // SEPARATE delegate callback — `didCompleteWithError`'s
        // `defer { finishTask() }`. Until then the pointer is live and
        // Foundation is already tearing the task down.
        let nativeTaskPointerLive = false;
        let detached = false;
        const dropPointerOnALaterTurn = () => {
          // A later turn, never the one that settled the promise: that gap is
          // the whole bug.
          setTimeout(() => {
            nativeTaskPointerLive = false;
          }, 0);
        };
        // Both `release()` and Hermes collecting the handle land here. In
        // expo-modules-core 57.0.14 the shared-object registry wires a releaser
        // into the C++ native state's destructor
        // (SharedObjectRegistry.swift:127-135, SharedObject.cpp:18-20), so
        // `~NativeState()` calls the very `sharedObjectWillRelease()` that
        // `release()` does. There is no third behaviour to model, only two
        // doors into one.
        const sharedObjectWillRelease = () => {
          if (detached) {
            return;
          }
          detached = true;
          if (nativeTaskPointerLive) {
            state.releasesDuringNativeTeardown += 1;
            throw new Error(
              'EXC_BAD_ACCESS: FileSystemDownloadTask.sharedObjectWillRelease cancelled a task Foundation is already tearing down',
            );
          }
        };
        const task = {
          downloadAsync: async () => {
            nativeTaskPointerLive = true;
            try {
              const file = await runFakeTransfer(destination, options);
              return state.taskResolvesNull ? null : file;
            } finally {
              // Hermes may collect the handle on the tick the promise settles:
              // its last JS use was the `await`, and the JS object's
              // native-state slot is the only strong owner of the C++ state
              // whose destructor fires the releaser. Model that collection
              // BEFORE the pointer drops — the app has to be the thing keeping
              // the handle reachable, not GC timing.
              collectIfUnreachable();
              dropPointerOnALaterTurn();
            }
          },
          release: () => {
            state.taskReleases += 1;
            // `sharedObjectWillRelease()` cancels `downloadTask` with no
            // completed-task guard. On a live pointer that is a use-after-free
            // and the process dies; here it is a loud, catchable throw.
            sharedObjectWillRelease();
          },
        };
        // A collection can only reach an unreferenced handle. `isRetainedByApp`
        // asks the app's own retention registry, so this stays a real test of
        // the app's behaviour rather than a scripted crash.
        function collectIfUnreachable() {
          if (detached) {
            return;
          }
          if (reachability.isRetainedByApp(task)) {
            return;
          }
          state.garbageCollectedTasks += 1;
          sharedObjectWillRelease();
        }
        state.collectUnreachableTasks.push(collectIfUnreachable);
        return task;
      },
    );

    create(_options?: { intermediates?: boolean; overwrite?: boolean }) {
      writeFakeFile(this.uri, { bytes: new Uint8Array(), text: '' });
    }

    writeSync(content: string) {
      writeFakeFile(this.uri, { bytes: new Uint8Array(), text: content });
    }

    textSync(): string {
      const entry = state.files.get(this.uri);
      if (entry?.text == null) {
        throw new Error(`no text at ${this.uri}`);
      }
      return entry.text;
    }

    delete() {
      const file = state.files.get(this.uri);
      if (!file) {
        throw new Error(`no such file: ${this.uri}`);
      }
      state.availableDiskSpace += file.size;
      state.deletedUris.push(this.uri);
      state.files.delete(this.uri);
    }

    readableStream() {
      const chunks = state.streamChunks ?? [this.bytes];
      let index = 0;
      return {
        getReader: () => ({
          read: async () => {
            if (state.readError) {
              throw state.readError;
            }
            if (index >= chunks.length) {
              return { done: true, value: undefined };
            }
            return { done: false, value: chunks[index++] };
          },
          cancel: async () => {},
        }),
      };
    }
  }

  function writeFakeFile(uri: string, content: { bytes: Uint8Array; text: string | null }): void {
    state.files.set(uri, {
      bytes: content.bytes,
      text: content.text,
      size: content.text !== null ? content.text.length : content.bytes.length,
      lastModified: state.files.size + 1,
    });
  }

  /** The shared body of both transport fakes: frames, abort, error, then bytes. */
  async function runFakeTransfer(
    destination: FakeFile,
    options?: {
      onProgress?: (data: { bytesWritten: number; totalBytes: number }) => void;
      signal?: AbortSignal;
    },
  ): Promise<FakeFile> {
    for (const frame of state.downloadProgressFrames) {
      options?.onProgress?.(frame);
    }
    if (options?.signal?.aborted) {
      throw new Error('AbortError: download cancelled');
    }
    if (state.downloadError) {
      throw state.downloadError;
    }
    writeFakeFile(destination.uri, { bytes: state.downloadBytes, text: null });
    // The decoded on-disk size the exact-size gate reads. Decoupled from the
    // sniffed bytes so a test can simulate a 269 MB artifact without allocating
    // one — or a short body, which is the gate's whole point.
    if (state.downloadedFileSize !== null) {
      const entry = state.files.get(destination.uri);
      if (entry) {
        state.files.set(destination.uri, { ...entry, size: state.downloadedFileSize });
      }
    }
    return destination;
  }

  return {
    Directory: FakeDirectory,
    File: FakeFile,
    Paths: {
      get cache() {
        return new FakeDirectory('cache-root');
      },
      get availableDiskSpace() {
        return state.availableDiskSpace;
      },
    },
  };
});
