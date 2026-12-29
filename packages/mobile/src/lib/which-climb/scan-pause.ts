export function scanPause(signal: AbortSignal) {
  // Give the scrubber, board picker and Back button a turn during inference.
  let deadline = performance.now() + 12;
  return () => {
    if (signal.aborted) {
      throw new Error('Scan cancelled');
    }
    if (performance.now() < deadline) {
      return null;
    }
    return new Promise<void>((resolve) => setTimeout(resolve, 0)).then(() => {
      if (signal.aborted) {
        throw new Error('Scan cancelled');
      }
      deadline = performance.now() + 12;
    });
  };
}
