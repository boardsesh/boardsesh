// A leaf of pure functions, so `instrument.ts` can load it before the OTel
// patching without pulling a driver in (same rule as `config`).
//
// Takes the values a query was called with out of everything sent to Sentry
// (#9156) and, by way of `redact-log-values`, out of our own logs (#9165). Leaves
// the SQL with its `$1` placeholders, which is what a failed query is diagnosed
// from (#4105). Three writers put values in an error:
//
// - Drizzle: `Failed query: <sql>\nparams: <values>`, plus `query` and `params`
//   as own properties.
// - Postgres, in the message (`invalid input syntax for type uuid: "x"`), the
//   detail (`Key (email)=(x) already exists.`) and the context. The SQLSTATE and
//   the constraint, table and column names stay.
// - Node, when the driver is handed the wrong type: `Received type number (42)`.
//
// The unsure case always loses text rather than keeping a value.

import { redactExceptions } from './redact-exceptions';

const REDACTED = '[redacted]';

const FAILED_QUERY = 'Failed query:';

/** Drizzle's message, or a Drizzle error as JSON, which has `query` and `params` but no message. */
const DRIZZLE_START = /Failed query:|"query\\*":/;
const DRIZZLE_PARAMS = /params(?:\\*")?:/;

/** The wordings that carry a value. `PostgresError` heads the driver's stack and its printed fields. */
const DRIVER_WORDING =
  /PostgresError|Key \(|ailing row contains|invalid input (?:syntax|value)|invalid value (?:"|for parameter)|out of range(?: for type|: ")|malformed [\w ]{1,40}literal|syntax error in ts|time zone "|Received type/;

/** One cheap test per string, so an event without a database error (nearly all of them) is only read. */
const MAY_HOLD_VALUES = new RegExp(`${DRIZZLE_START.source}|${DRIVER_WORDING.source}`);

/** The one wording that comes after its value: `value "99999999999" is out of range for type integer`. */
const WORDING_AFTER_VALUE = 'out of range for type';

/**
 * Quoted text Postgres prints after one of these words is the name of a thing in
 * the schema or the server. Any other quoted text is treated as a value. `near`
 * is a token of the SQL, but only at the end: elsewhere it can quote an input.
 * `"x" is not a view` names a relation when that is the whole message.
 */
const QUOTED_NAME =
  /\b(?:aggregate|class|collation|column|constraint|cursor|database|encoding|extension|family|field|file|function|index|language|operator|parameter|partition|policy|portal|privileges of the|procedure|publication|record|reference|relation|role|savepoint|schema|segment|sequence|server|slot|statement|subscription|table|table name|tablespace|trigger|type|user|view|window) "[\w$./-]{1,128}"|\bnear "[^"]{1,128}"$|^"[\w$./-]{1,128}"(?= is not an? (?:index|materialized view|sequence|table|view)$)/g;

const KEY = 'Key (';
const KEY_VALUES = ')=(';
const FAILING_ROW = 'ailing row contains (';
const ROW_VALUES_END =
  /\)( already exists\.| is not present in table "[\w.]+"\.| is still referenced from table "[\w.]+"\.)$/;

/** The same fields when a driver error went through `util.inspect` into one string. */
const INSPECTED_FIELDS = /\b(?:detail|where|internal_?[qQ]uery|parameters|args): [\s\S]*$/;

const RECEIVED_VALUE = /(Received type \w+) \([\s\S]*$/;

/**
 * What may stay behind the last quoted value: Postgres's own words, stack lines
 * with a source path, and the first fields `util.inspect` prints.
 */
const BEHIND_LAST_QUOTE =
  /^(?: is out of range for type [\w ]+| not recognized)?(?:\n +at (?:[\w.$<>#[\] ]+ \()?(?:\/|node:|file:\/\/)[^\s"()]+:\d+:\d+\)?)*(?: \{\n(?: +(?:severity\w*|code): '\w+',\n)*)?/;

/** Where the values of `Key (email)=(x) …` or `Failing row contains (x, …)` start, or -1. */
function rowValuesStart(text: string): number {
  const key = text.indexOf(KEY);
  const keyValues = key === -1 ? -1 : text.indexOf(KEY_VALUES, key);
  if (keyValues !== -1) {
    return keyValues + KEY_VALUES.length;
  }
  const row = text.indexOf(FAILING_ROW);
  return row === -1 ? -1 : row + FAILING_ROW.length;
}

/** Row values run to the end, whatever they contain; only Postgres's own closing words come back. */
function redactRowValues(text: string): string {
  const start = rowValuesStart(text);
  if (start === -1) {
    return text;
  }
  const end = ROW_VALUES_END.exec(text.slice(start))?.[1] ?? '';
  return `${text.slice(0, start)}${REDACTED})${end}`;
}

/** The first quote around a value, or -1 when every quoted part names something. */
function firstQuotedValue(text: string): number {
  return text.replace(QUOTED_NAME, (name) => name.replaceAll('"', "'")).indexOf('"');
}

/**
 * Whether the last quote in a text is the one that closes the value: yes in an
 * error's own `message`, perhaps in text it was copied into, no once it was cut.
 */
type TextEnd = 'whole' | 'unsure' | 'cut';

/**
 * For text known to come from the driver: every quoted part is a value unless it
 * names something. A value can hold any of the marks looked for here, quotes
 * included, so whichever comes first decides, and all of it goes up to the last
 * quote. The words behind that stay only when they can't be the value's own.
 */
function redactDriverText(text: string, end: TextEnd): string {
  const redactUnquoted = (part: string) => {
    const shortened = redactRowValues(part).replace(RECEIVED_VALUE, `$1 (${REDACTED})`);
    return text.includes('PostgresError') ? shortened.replace(INSPECTED_FIELDS, REDACTED) : shortened;
  };
  const quote = firstQuotedValue(text);
  if (quote === -1 || !redactUnquoted(text).startsWith(text.slice(0, quote + 1))) {
    return redactUnquoted(text);
  }
  let behind = end === 'cut' ? '' : text.slice(text.lastIndexOf('"') + 1);
  if (end === 'unsure') {
    behind = BEHIND_LAST_QUOTE.exec(behind)?.[0] ?? '';
  }
  return `${text.slice(0, quote + 1)}${REDACTED}"${redactUnquoted(behind)}`;
}

/** For text that starts with Drizzle's own. */
function redactDrizzleText(text: string): string {
  const params = DRIZZLE_PARAMS.exec(text);
  if (params) {
    return `${text.slice(0, params.index)}${params[0]} ${REDACTED}`;
  }
  // Truncated before its values. Anything Postgres said behind it still counts.
  const wordingStart = text.search(DRIVER_WORDING);
  return wordingStart === -1
    ? text
    : text.slice(0, wordingStart) + redactDriverText(text.slice(wordingStart), 'unsure');
}

/**
 * The text with every query value taken out.
 *
 * Drizzle's text is cut at the first `params:` after its prefix and everything
 * behind that goes. The values come last and can contain newlines, stack-like
 * lines and `params:` itself, so no later point is safe; SQL that spells
 * `params:` in a literal loses its tail instead.
 *
 * The first mark decides whose text it is. A `Failed query:` behind a value of
 * Postgres's is part of that value, not Drizzle's, as in
 * `Key (name)=(Failed query: x) already exists.`
 */
export function redactQueryValues(text: string): string {
  if (!MAY_HOLD_VALUES.test(text)) {
    return text;
  }
  const drizzleStart = text.search(DRIZZLE_START);
  const wording = DRIVER_WORDING.exec(text);
  if (wording && (drizzleStart === -1 || wording.index < drizzleStart)) {
    const start = wording[0] === WORDING_AFTER_VALUE ? 0 : wording.index;
    if (drizzleStart === -1) {
      return text.slice(0, start) + redactDriverText(text.slice(start), 'unsure');
    }
    const driverText = text.slice(start, drizzleStart);
    const redacted = redactDriverText(driverText, 'cut');
    if (redacted !== driverText) {
      return text.slice(0, start) + redacted;
    }
  }
  return text.slice(0, drizzleStart) + redactDrizzleText(text.slice(drizzleStart));
}

export type Rewrite = (text: string) => string;

/** The part of Sentry's `EventHint` that has the live errors behind an event. */
export type ErrorHint = { originalException?: unknown; syntheticException?: unknown };

/**
 * Bounds the work. Sentry follows five causes, but sends every error of a group
 * (`AggregateError`). When a value is found, the frames of an error past this
 * number go.
 */
export const MAX_LINKED_ERRORS = 100;

/** Every error an event can have been made from. */
export function linkedErrorsOf({ originalException, syntheticException }: ErrorHint): Array<Record<string, unknown>> {
  const linkedErrors = new Set<Record<string, unknown>>();
  const link = (candidate: unknown) => {
    if (typeof candidate === 'object' && candidate !== null && linkedErrors.size < MAX_LINKED_ERRORS) {
      linkedErrors.add(candidate as Record<string, unknown>);
    }
  };
  [originalException, syntheticException].forEach(link);
  // The loop also visits what is linked on the way.
  for (const linkedError of linkedErrors) {
    const { cause, originalError, errors } = linkedError;
    // Sentry takes the first error out of a plain object that was captured.
    const attached = linkedError instanceof Error ? errors : Object.values(linkedError);
    [cause, originalError, ...(Array.isArray(attached) ? attached : [])].forEach(link);
  }
  return [...linkedErrors];
}

/** The longest message that is searched for as a whole. */
const MAX_SEARCHED_LENGTH = 200;

/** The text with a driver's message made safe. Behind a long one, the rest of the text goes too. */
function replaceDriverMessage(text: string, raw: string, safe: string): string {
  if (raw.length <= MAX_SEARCHED_LENGTH) {
    return text.replaceAll(raw, () => safe);
  }
  const start = text.indexOf(raw.slice(0, MAX_SEARCHED_LENGTH));
  return start === -1 ? text : text.slice(0, start) + safe;
}

/**
 * The generic rewrite, plus the exact messages of the driver errors behind this
 * event. Knowing the error is Postgres's own covers any wording it has, wherever
 * the message was copied to, not only the ones `DRIVER_WORDING` lists.
 */
export function rewriteFor(linkedErrors: Array<Record<string, unknown>>): Rewrite {
  // What a driver said, and the same without its values.
  const driverMessages = new Map<string, string>();
  for (const linkedError of linkedErrors) {
    const { message } = linkedError;
    if (typeof message === 'string' && isDriverError(linkedError)) {
      const safe = redactDriverText(message, 'whole');
      if (safe !== message) {
        driverMessages.set(message, safe);
      }
    }
  }
  if (driverMessages.size === 0) {
    return redactQueryValues;
  }
  return (text) => {
    let rewritten = text;
    for (const [raw, safe] of driverMessages) {
      rewritten = replaceDriverMessage(rewritten, raw, safe);
    }
    return redactQueryValues(rewritten);
  };
}

/** Both drivers, postgres.js and pg, put these on an error the server sent. */
export function isDriverError(record: Record<string, unknown>): boolean {
  return typeof record.code === 'string' && typeof record.severity === 'string';
}

/**
 * An error attached as `extra`, a context or a breadcrumb argument arrives as a
 * plain object with its own properties, so its values are separate strings that
 * nothing in the text gives away. Only the shape of the object does.
 */
export function hasValueFields(record: Record<string, unknown>): boolean {
  const { query, message } = record;
  return (
    isDriverError(record) ||
    typeof query === 'string' ||
    (typeof message === 'string' && message.includes(FAILED_QUERY))
  );
}

function redactErrorFields(record: Record<string, unknown>): void {
  const { message, stack, detail, hint } = record;
  if (hasValueFields(record)) {
    for (const field of ['params', 'parameters', 'args']) {
      if (record[field] !== undefined) {
        record[field] = REDACTED;
      }
    }
  }
  if (!isDriverError(record)) {
    return;
  }
  if (typeof message === 'string') {
    const safe = redactDriverText(message, 'whole');
    record.message = safe;
    if (typeof stack === 'string') {
      record.stack = replaceDriverMessage(stack, message, safe);
    }
  }
  if (typeof hint === 'string') {
    record.hint = redactDriverText(hint, 'whole');
  }
  if (typeof detail === 'string') {
    // `Key (email)=([redacted]) already exists.` still names the column. No other
    // detail has a shape that says where its values are.
    record.detail = rowValuesStart(detail) === -1 ? REDACTED : redactRowValues(detail);
  }
  for (const field of ['where', 'internal_query', 'internalQuery']) {
    if (record[field] !== undefined) {
      record[field] = REDACTED;
    }
  }
}

function isPlainContainer(value: object): boolean {
  if (Array.isArray(value)) {
    return true;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** How one kind of output is walked. A Sentry event is edited where it is, a log line copied on the way (`redact-log-values`). */
export type Walk = {
  /** What to edit for `node`: itself, a copy, or undefined to leave it as it is. */
  editable: (node: object, field: string) => object | undefined;
  /** The string in `field` of `owner` without its values. `owner` is as it was before the walk edited a copy of it. */
  rewrite: (text: string, field: string, owner: object) => string;
  seen: Map<object, object>;
};

/** Rewrite every string under `node` and hand back what was edited for it. */
export function redactTree(node: object, walk: Walk, field = ''): object {
  const known = walk.seen.get(node);
  if (known) {
    return known;
  }
  const editable = walk.editable(node, field);
  if (!editable) {
    return node;
  }
  walk.seen.set(node, editable);
  const record = editable as Record<string, unknown>;
  redactErrorFields(record);
  for (const key of Object.keys(record)) {
    const value = record[key];
    let redacted = value;
    if (typeof value === 'string') {
      redacted = walk.rewrite(value, key, node);
    } else if (typeof value === 'object' && value !== null) {
      redacted = redactTree(value, walk, key);
    }
    if (redacted !== value) {
      record[key] = redacted;
    }
  }
  return record;
}

/**
 * Only plain objects and arrays are walked: class instances (Sentry scopes) are
 * never sent. Stack frames hold our own source lines and paths, and Sentry groups
 * on them, so they stay as they are; `redactExceptions` takes out the ones a value
 * was mistaken for.
 */
function redactInPlace(node: object, rewrite: Rewrite): void {
  redactTree(node, {
    editable: (value, field) => (field !== 'stacktrace' && isPlainContainer(value) ? value : undefined),
    rewrite: (text) => rewrite(text),
    seen: new Map(),
  });
}

/** Ids, times and names the SDK sets itself. None of them can hold a query's values. */
const SDK_FIELDS = new Set([
  'environment',
  'event_id',
  'level',
  'op',
  'origin',
  'parent_span_id',
  'platform',
  'release',
  'sdk',
  'server_name',
  'span_id',
  'start_timestamp',
  'timestamp',
  'trace_id',
  'type',
]);

/** What goes out when redaction itself fails: enough to see that it did, and nothing it could not read. */
function withoutText<TEvent extends object>(event: TEvent): TEvent {
  const bare: Record<string, unknown> = {};
  for (const key of Object.keys(event)) {
    if (SDK_FIELDS.has(key)) {
      bare[key] = (event as Record<string, unknown>)[key];
    } else if (key === 'exception') {
      bare.exception = { values: [{ type: 'Error', value: 'Query value redaction failed' }] };
    } else if (key === 'data') {
      bare.data = {};
    }
  }
  return bare as TEvent;
}

/**
 * Sentry `beforeSend` / `beforeSendTransaction` / `beforeSendSpan` step. Edits
 * the event in place and hands it back. Real stack frames are left alone, and tags
 * and fingerprints change only when a value is in one, so events group as they did.
 *
 * Never throws. A throw here would drop the event, and Sentry then reports the
 * thrown error without calling `beforeSend` again.
 */
export function redactQueryValuesFromEvent<TEvent>(event: TEvent, hint?: ErrorHint): TEvent {
  if (typeof event !== 'object' || event === null) {
    return event;
  }
  try {
    const linkedErrors = linkedErrorsOf(hint ?? {});
    const rewrite = rewriteFor(linkedErrors);
    const { exception } = event as { exception?: { values?: unknown } };
    if (Array.isArray(exception?.values)) {
      redactExceptions(exception.values, linkedErrors, rewrite);
    }
    redactInPlace(event, rewrite);
    return event;
  } catch {
    return withoutText(event);
  }
}

/**
 * A log attribute can be a live object, an Error included, which Sentry turns
 * into JSON after this step. Do the same first: the copy is what would be sent,
 * and the caller's own object is not edited.
 */
function redactAttribute(attribute: unknown): unknown {
  if (typeof attribute === 'string') {
    return redactQueryValues(attribute);
  }
  if (typeof attribute !== 'object' || attribute === null) {
    return attribute;
  }
  try {
    const wrapped = JSON.parse(JSON.stringify({ attribute })) as { attribute?: unknown };
    redactInPlace(wrapped, redactQueryValues);
    return wrapped.attribute;
  } catch {
    return REDACTED;
  }
}

/** Sentry `beforeSendLog` step, for `Sentry.logger`. Returns a copy and never throws. */
export function redactQueryValuesFromLog<TLog extends { message: unknown; attributes?: Record<string, unknown> }>(
  log: TLog,
): TLog {
  try {
    const attributes = Object.fromEntries(
      Object.entries(log.attributes ?? {}).map(([name, attribute]) => [name, redactAttribute(attribute)]),
    );
    return { ...log, message: redactQueryValues(String(log.message)), attributes };
  } catch {
    return { ...log, message: REDACTED, attributes: {} };
  }
}
