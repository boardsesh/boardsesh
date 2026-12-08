/** Pad response to a minimum duration to prevent timing-based enumeration. */
export async function consistentDelay(startTime: number, minMs: number): Promise<void> {
  const remaining = minMs - (Date.now() - startTime);
  if (remaining > 0) {
    await new Promise((resolve) => setTimeout(resolve, remaining));
  }
}
