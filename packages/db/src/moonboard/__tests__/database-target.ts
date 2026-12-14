const TARGET_ERROR = 'MoonBoard database tests require a local *_test database without URL overrides';

/** Reject production-shaped targets before any test constructs a SQL client. */
export function localMoonBoardTestDatabaseUrl(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(TARGET_ERROR);
  }
  if (
    !['postgres:', 'postgresql:'].includes(parsed.protocol) ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) ||
    !/^\/[a-zA-Z0-9_]+_test$/.test(parsed.pathname) ||
    parsed.search !== ''
  ) {
    throw new Error(TARGET_ERROR);
  }
  return value;
}
