// Strict fields shared by the release manifest and native device captures.
export const AUTOMATIC_TRIGGERS = ['auto-download-all', 'adopt-auto'] as const;
export type Trigger = (typeof AUTOMATIC_TRIGGERS)[number] | 'download-all';
export type BulkValidationRequest = {
  requestId: string;
  batchId: string;
  personKey: string;
  releaseId: string;
  scopeKey: string;
  boardType: string;
  trigger: Trigger;
  requestedScopeCount: number;
  requestedAt: string;
  startedAt?: string;
  startedReleaseId?: string;
  completedAt?: string;
  completedReleaseId?: string;
  outcome?: 'completed' | 'already_available' | 'cancelled';
  cancelledAt?: string;
  failure?: 'expected' | 'genuine' | 'unknown';
  restartCount: number;
};

export function record(input: unknown, location: string, allowedKeys: readonly string[]): Record<string, unknown> {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error(`${location}: expected object`);
  }
  for (const key of Object.keys(input)) {
    if (!allowedKeys.includes(key)) {
      throw new Error(`${location}.${key}: unexpected field`);
    }
  }
  return input as Record<string, unknown>;
}
export function string(input: unknown, location: string): string {
  if (typeof input !== 'string' || input.trim() === '') {
    throw new Error(`${location}: expected nonempty string`);
  }
  return input;
}
export function boolean(input: unknown, location: string): boolean {
  if (typeof input !== 'boolean') {
    throw new Error(`${location}: expected boolean`);
  }
  return input;
}
export function integer(input: unknown, location: string): number {
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < 0) {
    throw new Error(`${location}: expected nonnegative safe integer`);
  }
  return input;
}
export function nullableInteger(input: unknown, location: string): number | null {
  return input === null ? null : integer(input, location);
}
export function timestamp(input: unknown, location: string): string {
  const text = string(input, location);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(text) || !Number.isFinite(Date.parse(text))) {
    throw new Error(`${location}: expected UTC ISO timestamp`);
  }
  if (new Date(text).toISOString().replace('.000Z', 'Z') !== text.replace('.000Z', 'Z')) {
    throw new Error(`${location}: invalid calendar timestamp`);
  }
  return text;
}
export function enumeration<const Options extends readonly string[]>(
  input: unknown,
  options: Options,
  location: string,
): Options[number] {
  const text = string(input, location);
  if (!options.includes(text)) {
    throw new Error(`${location}: expected ${options.join(', ')}`);
  }
  return text;
}
export function array<T>(input: unknown, location: string, parse: (entry: unknown, location: string) => T): T[] {
  if (!Array.isArray(input)) {
    throw new Error(`${location}: expected array`);
  }
  return input.map((entry: unknown, index: number) => parse(entry, `${location}[${index}]`));
}
export const strings = (input: unknown, location: string): string[] => array(input, location, string);
