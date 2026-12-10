/** Orders snapshot writes and fences callbacks scheduled before a clear. */
export function createQueueSnapshotWriteLane() {
  let generation = 0;
  let writeQueue: Promise<void> = Promise.resolve();

  function enqueue(write: () => Promise<void>): Promise<void> {
    // A failed storage operation must not block the next queued write or clear.
    const operation = writeQueue.then(write, write);
    writeQueue = operation.catch(() => undefined);
    return operation;
  }

  return {
    getGeneration: () => generation,
    invalidate: () => {
      generation += 1;
    },
    write(write: () => Promise<void>, expectedGeneration = generation): Promise<void> {
      return enqueue(async () => {
        if (expectedGeneration !== generation) {
          return;
        }
        await write();
      });
    },
    clear(remove: () => Promise<void>): Promise<void> {
      generation += 1;
      return enqueue(remove);
    },
  };
}
