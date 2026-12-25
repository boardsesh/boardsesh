import { getGraphqlErrors } from './extract-error-message';
import { readRequestFailure, withoutRefusedValue, type RequestFailure } from './request-failure';

/**
 * Keeps a failed request out of the app's error reports. graphql-request writes the whole request into the message
 * of its error, with every variable, and that message travels: into the stack, into an error that wraps it, into a
 * console line. Everything here takes something on its way out and gives back the same thing without the request.
 * What has none in it comes back untouched, the same object, so it's cheap to ask about every error.
 *
 * None of it throws. It runs where an error is being handled already, and on top of every handler for uncaught ones.
 * What can't be read (a getter that throws, say) is replaced, because nobody can tell what's in it.
 *
 * The filters of `reportHandledError` read the server's answer, so clean an error after them, never before.
 */

// Deeper than Sentry reads: it follows five causes, and flattens what is attached below six levels.
const MAX_DEPTH = 8;
export const UNREADABLE = 'Error report could not be cleaned';

/** What Sentry and Observe get for a failed request. */
class RequestFailedError extends Error {
  readonly fingerprint: string[];
  constructor({ message, fingerprint }: RequestFailure) {
    super(message);
    this.fingerprint = fingerprint;
  }
}

/** The words an error was reported with, by the words it had: what somebody built from its message is found by them. */
type Renamed = ReadonlyMap<string, string>;
const NOTHING_RENAMED: Renamed = new Map();

/** The clean errors of each depth. Errors can share a list of `errors`, and a list can be in one of its own. */
type CleanByDepth = Map<object, unknown>[];

// Sentry sends an error once, and knows it by the object. A screen and React Query both report the same failure, so it
// has to become the same clean one for both.
const cleanBefore = new WeakMap<object, unknown>();

export function withoutRequest(error: unknown): unknown {
  if (typeof error !== 'object' || error === null) {
    return cleanError(error, 0, []);
  }
  const clean = cleanBefore.get(error) ?? cleanError(error, 0, []);
  if (clean !== error) {
    cleanBefore.set(error, clean);
  }
  return clean;
}

/** Groups what `withoutRequest` gave back by operation and code. Null for the rest, which Sentry groups by itself. */
export function requestFingerprint(clean: unknown): string[] | null {
  return clean instanceof RequestFailedError ? clean.fingerprint : null;
}

function cleanError(error: unknown, depth: number, known: CleanByDepth): unknown {
  if ((typeof error !== 'object' && typeof error !== 'string') || error === null || depth > MAX_DEPTH) {
    return error;
  }
  if (typeof error === 'string') {
    return orUnreadable(() => textWithoutRequest(error));
  }
  const atThisDepth = (known[depth] ??= new Map<object, unknown>());
  if (!atThisDepth.has(error)) {
    atThisDepth.set(
      error,
      orUnreadable(() => {
        const failure = readRequestFailure(error);
        if (failure) {
          return withNameAndStackOf(error, new RequestFailedError(failure));
        }
        return error instanceof Error ? cleanWrapper(error, depth, known) : error;
      }),
    );
  }
  return atThisDepth.get(error);
}

function orUnreadable(clean: () => unknown): unknown {
  try {
    return clean();
  } catch {
    return new Error(UNREADABLE);
  }
}

/** An error that has a failed request as its cause, among its `errors`, or only in its words. */
function cleanWrapper(error: Error, depth: number, known: CleanByDepth): Error {
  const { cause, errors } = error as { cause?: unknown; errors?: unknown };
  const cleanInner = (inner: unknown) => cleanError(inner, depth + 1, known);
  const cleanCause = cleanInner(cause);
  const cleanErrors = Array.isArray(errors) ? sameUnlessChanged(errors, cleanInner) : errors;
  // Somebody can put anything in `message`, and an engine can leave `stack` out.
  const [words, stack] = [String(error.message), String(error.stack)];
  const message = textWithoutRequest(words, renamedWords(cause, cleanCause));
  const isSame = cleanCause === cause && cleanErrors === errors && message === words;
  if (isSame && textWithoutRequest(stack) === stack) {
    return error;
  }
  const clean = new Error(message, cleanCause === undefined ? undefined : { cause: cleanCause });
  return withNameAndStackOf(error, cleanErrors === undefined ? clean : Object.assign(clean, { errors: cleanErrors }));
}

/** The stack still says where it was thrown. It starts with the message once more, so that part is the clean one. */
function withNameAndStackOf(error: object, clean: Error): Error {
  const { name, message, stack } = error as { name?: unknown; message?: unknown; stack?: unknown };
  if (typeof name === 'string' && name !== clean.name) {
    clean.name = name;
  }
  if (typeof stack === 'string') {
    const frames = framesOf(stack, typeof message === 'string' ? message : '');
    clean.stack =
      frames === null ? textWithoutRequest(stack) : `${clean.name}: ${clean.message}${textWithoutRequest(frames)}`;
  }
  return clean;
}

// Hermes leaves the middle of a deep one out: `    ... skipping 40 frames`.
const FRAME = /^\s+(?:at|\.\.\.) /;

/**
 * The lines of a stack that say where. The text is written when somebody first reads it, so in front of them can be an
 * older message than the one the error has now, and that one can be a word of it. Null when there are none, as in
 * Safari, which writes them another way and no message.
 */
function framesOf(stack: string, message: string): string | null {
  const at = stack.indexOf(message);
  // A message can have lines that look like one of these.
  const rest = at === -1 ? stack : stack.slice(at + message.length);
  // Line by line, up from the end: one pattern for all of them takes seconds on a long text.
  const lines = rest.trimEnd().split('\n');
  let first = lines.length;
  while (first > 1 && FRAME.test(lines[first - 1])) {
    first -= 1;
  }
  if (first < lines.length) {
    return `\n${lines.slice(first).join('\n')}`;
  }
  return at === -1 || message === '' ? null : rest;
}

/** Pairs the words of an error with those of its clean one, and the same for every error inside it. */
export function renamedWords(error: unknown, clean: unknown, renamed = new Map<string, string>()): Renamed {
  try {
    pairWords(error, clean, renamed, new Set());
  } catch {
    // What could be read of it is in there.
  }
  return renamed;
}

function pairWords(error: unknown, clean: unknown, renamed: Map<string, string>, known: Set<Error>): void {
  if (error === clean || !(clean instanceof Error) || typeof error !== 'object' || error === null || known.has(clean)) {
    return;
  }
  known.add(clean);
  const { message } = error as { message?: unknown };
  if (typeof message === 'string' && message !== '') {
    renamed.set(message, clean.message);
  }
  // Also what the server said, on its own: `new Error(extractGraphqlMessage(error))` is made of that.
  for (const { message: words } of getGraphqlErrors(error)) {
    if (words) {
      renamed.set(words, clean.message);
    }
  }
  const { cause, errors } = error as { cause?: unknown; errors?: unknown };
  pairWords(cause, clean.cause, renamed, known);
  const { errors: cleanErrors } = clean as { errors?: unknown };
  if (Array.isArray(errors) && Array.isArray(cleanErrors)) {
    errors.forEach((one, index) => pairWords(one, cleanErrors[index], renamed, known));
  }
}

const HTTP_ANSWER = '{"response":';

/** The words of an error on their own: a message, a stack, a console line, or JSON made of one of them. */
export function textWithoutRequest(text: string, renamed: Renamed = NOTHING_RENAMED): string {
  for (const [words, clean] of renamed) {
    if (text === words) {
      return clean;
    }
    // `Sync failed: <words>`. Only at the end, because the words can be as short as "no".
    if (text.endsWith(`: ${words}`)) {
      return `${textWithoutRequest(text.slice(0, -words.length))}${clean}`;
    }
  }
  const start = text.indexOf(HTTP_ANSWER);
  if (start === -1) {
    // Quoted once more, in the JSON of something that held the message. It can't be read back from here.
    return text.includes('{\\"response\\":') ? 'GraphQL request failed' : withoutRefusedValue(text);
  }
  // JSON has no line breaks of its own, so the request ends on this line. The stack is on the next ones.
  const lineEnd = text.indexOf('\n', start);
  const line = lineEnd === -1 ? text.slice(start) : text.slice(start, lineEnd);
  const end = line.lastIndexOf('}') + 1;
  const thrown = parseThrown(line.slice(0, end));
  const failed = thrown ? readRequestFailure(thrown)?.message : undefined;
  const after = lineEnd === -1 ? '' : textWithoutRequest(text.slice(lineEnd));
  if (!failed) {
    // Cut short, or two on one line. Then nobody can say which of the words before it are the server's.
    return `GraphQL request failed${after}`;
  }
  const words = `${serversWords(thrown)}: `;
  const before = text.slice(0, start);
  const ours = before.endsWith(words) ? before.slice(0, -words.length) : '';
  return `${ours}${failed}${line.slice(end)}${after}`;
}

function parseThrown(json: string): { response?: { status?: unknown; errors?: { message?: unknown }[] } } | null {
  try {
    const parsed: unknown = JSON.parse(json);
    return typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/** What graphql-request writes in front of the JSON. */
function serversWords(thrown: ReturnType<typeof parseThrown>): string {
  const { errors, status } = thrown?.response ?? {};
  const words = Array.isArray(errors) ? errors[0]?.message : undefined;
  return typeof words === 'string' ? words : `GraphQL Error (Code: ${String(status)})`;
}

/** Anything attached to a report: tags, extras, a breadcrumb, an event. Also once the SDK made plain objects of it. */
export function valueWithoutRequest<T>(value: T, renamed: Renamed = NOTHING_RENAMED): T {
  return cleanValue(value, renamed, 0, new WeakMap()) as T;
}

function cleanValue(value: unknown, renamed: Renamed, depth: number, known: WeakMap<object, unknown>): unknown {
  try {
    if (typeof value === 'string') {
      return textWithoutRequest(value, renamed);
    }
    if (typeof value !== 'object' || value === null || depth > MAX_DEPTH) {
      return value;
    }
    if (!known.has(value)) {
      known.set(value, '[Circular]');
      known.set(value, cleanObject(value, renamed, depth, known));
    }
    return known.get(value);
  } catch {
    return UNREADABLE;
  }
}

function cleanObject(value: object, renamed: Renamed, depth: number, known: WeakMap<object, unknown>): unknown {
  if (value instanceof Error) {
    return withoutRequest(value);
  }
  if (Array.isArray(value)) {
    return sameUnlessChanged(value, (one) => cleanValue(one, renamed, depth + 1, known));
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return value;
  }
  if (('response' in value && 'request' in value) || 'graphqlErrors' in value) {
    const failure = readRequestFailure(value);
    if (failure) {
      // The SDK flattens what is deep in it, the code first, while the words of the error still have it.
      const words: unknown = 'message' in value ? value.message : null;
      const clean = typeof words === 'string' ? textWithoutRequest(words) : words;
      return clean === words ? failure.message : clean;
    }
  }
  const entries: [string, unknown][] = Object.entries(value);
  const cleanEntries = sameUnlessChanged(entries, (entry): [string, unknown] => {
    const clean = cleanValue(entry[1], renamed, depth + 1, known);
    return clean === entry[1] ? entry : [entry[0], clean];
  });
  return cleanEntries === entries ? value : Object.fromEntries(cleanEntries);
}

function sameUnlessChanged<T>(list: T[], clean: (one: T) => T): T[] {
  const cleaned = list.map(clean);
  return cleaned.some((one, index) => one !== list[index]) ? cleaned : list;
}
