// A leaf of pure functions with no imports, so `instrument.ts` can load it
// before the OTel patching without pulling anything else in.
//
// Sentry traces every Redis command and puts all its arguments in the span. Ours
// name people and places: a rate limit's key has the account id, and the
// allowance for guest Wi-Fi (`utils/guest-wifi-reveal-budget.ts`) has the gym a
// climber asked at. A span keeps the name of the command, which is what its
// timing is read by.

type Fields = Record<string, unknown>;

/** The old and the new name of the same thing: the SDK uses either, by version of the Redis client. */
const SYSTEM_FIELDS = ['db.system', 'db.system.name'];
const STATEMENT_FIELDS = ['db.query.text', 'db.statement'];
/** Keys of values that were read, when the SDK is told to follow a cache. */
const KEY_FIELDS = ['cache.key', 'db.operation.parameters', 'db.query.summary'];

const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A streamed span wraps an attribute with its type. */
const plain = (attribute: unknown): unknown => (isFields(attribute) ? attribute.value : attribute);

/** What the SDK calls a span that runs no single command. */
const NAMES_WITHOUT_A_COMMAND = /^(redis[-.])?(connect|pipeline|multi)$/i;

/** `eval` of `eval <script> 4 <key> …`. Anything that doesn't look like a command's name goes as well. */
function commandOf(text: unknown): string {
  const first = typeof text === 'string' ? text.trimStart().split(/\s/, 1)[0] : '';
  return /^[a-z][a-z._-]{0,31}$/i.test(first) ? first : 'redis';
}

/** One span, as it ends up in a transaction (`data`, `description`) or streamed (`attributes`, `name`). */
function redactSpan(span: Fields): void {
  const attributes = [span.data, span.attributes].filter(isFields);
  const isRedis =
    attributes.some((fields) => SYSTEM_FIELDS.some((field) => plain(fields[field]) === 'redis')) ||
    /\bredis\b/.test(`${String(span.op)} ${String(span.origin)}`);
  if (!isRedis) {
    return;
  }
  let command = 'redis';
  for (const fields of attributes) {
    for (const field of STATEMENT_FIELDS) {
      const statement = fields[field];
      if (statement === undefined) {
        continue;
      }
      command = commandOf(plain(statement));
      if (isFields(statement)) {
        statement.value = command;
      } else {
        fields[field] = command;
      }
    }
    for (const field of KEY_FIELDS) {
      delete fields[field];
    }
  }
  for (const field of ['description', 'name']) {
    const text = span[field];
    // The SDK names a span after the command, its whole statement or the key it read.
    if (typeof text === 'string' && text !== `redis-${command}` && !NAMES_WITHOUT_A_COMMAND.test(text)) {
      span[field] = command;
    }
  }
  // Redis quotes the arguments of a command that it doesn't know.
  if (typeof span.status === 'string' && /\s/.test(span.status)) {
    span.status = 'internal_error';
  }
}

/**
 * Sentry `beforeSend` / `beforeSendTransaction` / `beforeSendSpan` step. Edits the event in place and hands
 * it back. A transaction has its spans in `spans` and is one itself, which it describes in `contexts.trace`.
 */
export function redactRedisSpansFromEvent<TEvent>(event: TEvent): TEvent {
  if (!isFields(event)) {
    return event;
  }
  const { spans, contexts } = event;
  const trace = isFields(contexts) ? contexts.trace : undefined;
  for (const span of [event, trace, ...(Array.isArray(spans) ? (spans as unknown[]) : [])]) {
    if (isFields(span)) {
      redactSpan(span);
    }
  }
  return event;
}
