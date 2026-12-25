import { DrizzleQueryError } from 'drizzle-orm/errors';
import { describe, expect, it } from 'vite-plus/test';
import {
  redactQueryValues,
  redactQueryValuesFromEvent,
  redactQueryValuesFromLog,
} from '@boardsesh/db/client/redact-query-values';

// The module lives in `@boardsesh/db`, whose own node:test suite is not part of
// CI's test run. This file is.

const email = 'climber@example.com';
const userId = '6f1d2c3b-0a4e-4b57-9c1d-2e3f4a5b6c7d';
const selectUser = 'select "id", "email" from "users" where "users"."id" = $1 and "users"."email" = $2';

describe('redactQueryValues on a failed Drizzle query', () => {
  it('keeps the SQL and its placeholders and drops the values', () => {
    // The installed Drizzle writes the message, so a release that words it
    // differently fails here instead of sending values.
    const { message } = new DrizzleQueryError(selectUser, [userId, email]);
    expect(message).toContain(email);
    expect(redactQueryValues(message)).toBe(`Failed query: ${selectUser}\nparams: [redacted]`);
  });

  it.each([
    ['newlines', `first line\nsecond line ${email}\n`],
    ['their own params: line', `x\nparams: ${email}`],
    ['the whole prefix', `Failed query: select 1\nparams: ${email}`],
    ['stack-like lines', `x\n    at climb (${email}:1:2)`],
  ])('drops values with %s', (_shape, comment) => {
    const { message } = new DrizzleQueryError('insert into "comments" values ($1, $2)', [comment, userId]);
    expect(redactQueryValues(message)).toBe('Failed query: insert into "comments" values ($1, $2)\nparams: [redacted]');
  });

  it('cuts at the first params: when the SQL spells it in a literal', () => {
    const { message } = new DrizzleQueryError(`select 'params: none' from t where a = $1`, [email]);
    expect(redactQueryValues(message)).toBe(`Failed query: select 'params: [redacted]`);
  });

  it('cuts a message that was copied into a longer text, or into JSON', () => {
    const { message, stack } = new DrizzleQueryError(selectUser, [userId, email]);
    for (const text of [`[updateProfile] failed: ${stack}`, JSON.stringify({ message })]) {
      const redacted = redactQueryValues(text);
      expect(redacted).toContain('$1');
      expect(redacted).not.toContain(email);
      expect(redacted).not.toContain(userId);
    }
  });

  it('leaves SQL that was already truncated before its values', () => {
    const truncated = 'Failed query: select "id" from "users" where';
    expect(redactQueryValues(truncated)).toBe(truncated);
    expect(redactQueryValues(`${truncated}\nPostgresError: Key (email)=(${email}) already exists.`)).toBe(
      `${truncated}\nPostgresError: Key (email)=([redacted]) already exists.`,
    );
  });

  it('cuts a Drizzle error that was turned into JSON, which leaves its message out', () => {
    const json = JSON.stringify(new DrizzleQueryError('select 1 where a = $1', [email]));
    expect(json).toContain(email);
    for (const text of [`failed ${json}`, JSON.stringify({ json })]) {
      expect(redactQueryValues(text)).not.toContain(email);
      expect(redactQueryValues(text)).toContain('where a = $1');
    }
    const requestBody = '{"query":"query Board { board { id } }","variables":{"id":"1"}}';
    expect(redactQueryValues(requestBody)).toBe(requestBody);
  });
});

describe('redactQueryValues on Postgres and driver messages', () => {
  it.each([
    [`invalid input syntax for type uuid: "${email}"`, 'invalid input syntax for type uuid: "[redacted]"'],
    [`invalid input value for enum board_type: "${email}"`, 'invalid input value for enum board_type: "[redacted]"'],
    ['value "99999999999" is out of range for type integer', 'value "[redacted]" is out of range for type integer'],
    ['date/time field value out of range: "1990-02-31"', 'date/time field value out of range: "[redacted]"'],
    [`malformed array literal: "${email}"`, 'malformed array literal: "[redacted]"'],
    [`syntax error in tsquery: "${email} &"`, 'syntax error in tsquery: "[redacted]"'],
    [`invalid value for parameter "TimeZone": "${email}"`, 'invalid value for parameter "TimeZone": "[redacted]"'],
    // A value with quotes in it, one that imitates a name, and one with a newline.
    [`invalid input syntax for type uuid: "a" column "${email}"`, 'invalid input syntax for type uuid: "[redacted]"'],
    [`invalid input syntax for type uuid: "a\n${email}"`, 'invalid input syntax for type uuid: "[redacted]"'],
    [`Key (email)=(${email}) already exists.`, 'Key (email)=([redacted]) already exists.'],
    [
      `Key (lower(email::text))=(a) b\n${email}) already exists.`,
      'Key (lower(email::text))=([redacted]) already exists.',
    ],
    [
      `Key (user_id)=(${userId}) is not present in table "users".`,
      'Key (user_id)=([redacted]) is not present in table "users".',
    ],
    [`Failing row contains (1, ${email}, null).`, 'Failing row contains ([redacted])'],
    [
      'The "string" argument must be of type string or an instance of Buffer. Received type number (4815162342)',
      'The "string" argument must be of type string or an instance of Buffer. Received type number ([redacted])',
    ],
  ])('%s', (message, expected) => {
    expect(redactQueryValues(message)).toBe(expected);
    // A span passes two hooks, and `mask-error` runs before `beforeSend`.
    expect(redactQueryValues(expected)).toBe(expected);
  });

  it.each([
    'duplicate key value violates unique constraint "users_email_unique"',
    'insert or update on table "ticks" violates foreign key constraint "ticks_user_id_fk"',
    'null value in column "email" of relation "users" violates not-null constraint',
    'column "presence_seq" does not exist',
    'could not resize shared memory segment "/PostgreSQL.523119486" to 1048576 bytes: No space left on device',
    'canceling statement due to statement timeout',
    'Unexpected token } in JSON at position 4',
    'Board not found',
  ])('leaves "%s" as it is, also when it heads a stack', (message) => {
    expect(redactQueryValues(message)).toBe(message);
    const stack = `PostgresError: ${message}\n    at ErrorResponse (/app/node_modules/postgres/src/connection.js:839:26)`;
    expect(redactQueryValues(stack)).toBe(stack);
  });

  it.each([
    [`Key (name)=(Failed query: ${email}) already exists.`, 'Key (name)=([redacted])'],
    [`Key (name)=(a Failed query: ${email} params: b) already exists.`, 'Key (name)=([redacted])'],
    [
      `invalid input syntax for type uuid: "Failed query: ${email}"`,
      'invalid input syntax for type uuid: "[redacted]"',
    ],
    [
      `invalid input syntax for type uuid: "a"${email} Failed query: b"`,
      'invalid input syntax for type uuid: "[redacted]"',
    ],
  ])('does not take a value for a failed query: %s', (message, expected) => {
    expect(redactQueryValues(message)).toBe(expected);
  });

  it('drops the rest of a value whose closing quote was cut off', () => {
    for (const value of [`a"${email} and more`, `a"\n    at ${email} and more`]) {
      const cut = `invalid input syntax for type uuid: "${value}"`.slice(0, -5);
      expect(redactQueryValues(cut)).toBe('invalid input syntax for type uuid: "[redacted]"');
    }
  });

  it('keeps the words around an error that was copied into a longer line', () => {
    const line = `gym "Example Wall" failed: PostgresError: invalid input syntax for type uuid: "${email}"\n    at ErrorResponse (/app/connection.js:839:26)`;
    expect(redactQueryValues(line)).toBe(line.replace(email, '[redacted]'));
  });

  it('cuts the fields of a driver error that was printed into the text', () => {
    const printed = `PostgresError: could not serialize access {\n  code: '40001',\n  detail: 'Reason ${email}',\n  where: 'x'\n}`;
    expect(redactQueryValues(printed)).toBe(
      "PostgresError: could not serialize access {\n  code: '40001',\n  [redacted]",
    );
  });
});

describe('redactQueryValuesFromEvent', () => {
  it('hands back the same event, unedited, when nothing carries a value', () => {
    const event = { message: 'Board not found', extra: { boardPath: 'kilter/1' }, tags: { pgCode: '23505' } };
    const before = structuredClone(event);
    expect(redactQueryValuesFromEvent(event)).toBe(event);
    expect(event).toEqual(before);
  });

  it('recognises values by the shape of an attached error', () => {
    const event = {
      extra: {
        failure: {
          message: 'boom',
          query: selectUser,
          params: [userId, email],
          cause: {
            code: '23505',
            severity: 'ERROR',
            message: 'duplicate key value violates unique constraint "users_email_unique"',
            detail: `Key (email)=(${email}) already exists.`,
            where: `unnamed portal parameter $2 = '${email}'`,
            constraint_name: 'users_email_unique',
            table_name: 'users',
            query: selectUser,
            parameters: [userId, email],
            args: [userId, email],
          },
        },
        other: { code: '40P01', severity: 'ERROR', detail: `Process 1 waits for ${userId}` },
      },
    };
    const { failure, other } = redactQueryValuesFromEvent(event).extra;
    expect(failure.query).toBe(selectUser);
    expect(failure.cause).toMatchObject({
      code: '23505',
      detail: 'Key (email)=([redacted]) already exists.',
      constraint_name: 'users_email_unique',
      table_name: 'users',
      query: selectUser,
    });
    expect(other.detail).toBe('[redacted]');
    expect(JSON.stringify(event)).not.toContain(email);
    expect(JSON.stringify(event)).not.toContain(userId);
  });

  it('covers any wording once the hint says the error came from Postgres', () => {
    const message = `"a"${email}" is not a valid thing`;
    const driverError = Object.assign(new Error(message), { code: '22023', severity: 'ERROR' });
    const event = {
      exception: { values: [{ type: 'error', value: message }] },
      extra: { logMessage: `x: ${message}` },
    };
    redactQueryValuesFromEvent(event, { originalException: new Error('outer', { cause: driverError }) });
    expect(event.exception.values[0].value).toBe('"[redacted]" is not a valid thing');
    expect(event.extra.logMessage).toBe('x: "[redacted]" is not a valid thing');
  });

  it.each([
    ['short', `no $& thing "${email}"`, 'x: no $& thing "[redacted]" at the wall'],
    // Behind a long one the rest of the text goes too.
    ['long', `no $& thing "${email}${'x'.repeat(300)}"`, 'x: no $& thing "[redacted]"'],
  ])('finds a %s driver message in other text, and in the stack of the error', (_name, message, expected) => {
    const failure = Object.assign(new Error(message), { code: '22023', severity: 'ERROR' });
    const attached = {
      code: '22023',
      severity: 'ERROR',
      message,
      stack: `error: ${message}\n    at a (/a:1:2)`,
    };
    const event = { message: `x: ${message} at the wall`, extra: { attached } };
    // The attached copy has to be safe on its own as well.
    const alone = structuredClone(event.extra);
    redactQueryValuesFromEvent(event, { originalException: failure });
    expect(event.message).toBe(expected);
    for (const { stack } of [event.extra.attached, redactQueryValuesFromEvent(alone).attached]) {
      expect(stack).toMatch(/^error: no \$& thing "\[redacted\]"/);
      expect(stack).not.toContain(email);
    }
  });

  it.each([
    'table name "ticks" specified more than once',
    '"board_stats" is not a materialized view',
    'remaining connection slots are reserved for roles with privileges of the "pg_use_reserved_connections" role',
  ])('keeps the name in "%s"', (message) => {
    const event = { exception: { values: [{ type: 'PostgresError', value: message }] } };
    const originalException = Object.assign(new Error(message), { code: '42809', severity: 'ERROR' });
    redactQueryValuesFromEvent(event, { originalException });
    expect(event.exception.values[0].value).toBe(message);
  });

  it('survives cycles and never edits a class instance', () => {
    class Scope {
      extra = { message: `Failed query: select $1\nparams: ${email}` };
    }
    const scope = new Scope();
    const event: Record<string, unknown> = {
      sdkProcessingMetadata: { scope },
      message: `Failed query: a\nparams: ${email}`,
    };
    event.self = event;
    redactQueryValuesFromEvent(event);
    expect(event.message).toBe('Failed query: a\nparams: [redacted]');
    expect(scope.extra.message).toContain(email);
  });

  it('sends the event without its text when it cannot be redacted, and does not throw', () => {
    const unreadable = {
      get trap(): string {
        throw new Error(email);
      },
    };
    const frozen = Object.freeze({ text: `Failed query: select $1\nparams: ${email}` });
    for (const extra of [unreadable, frozen]) {
      const event = {
        event_id: 'a',
        level: 'error',
        message: email,
        exception: { values: [{ type: 'Error', value: email }] },
        extra,
      };
      expect(redactQueryValuesFromEvent(event)).toEqual({
        event_id: 'a',
        level: 'error',
        exception: { values: [{ type: 'Error', value: 'Query value redaction failed' }] },
      });
    }
    expect(redactQueryValuesFromEvent(null)).toBeNull();
  });
});

describe('redactQueryValuesFromLog', () => {
  it('redacts the message and every attribute without editing the live error', () => {
    const cause = Object.assign(new Error('x'), {
      code: '23505',
      severity: 'ERROR',
      detail: `Key (email)=(${email}) x`,
    });
    const error = new DrizzleQueryError(selectUser, [userId, email], cause);
    const log = redactQueryValuesFromLog({
      level: 'error',
      message: `save failed: ${error.message}`,
      attributes: { error, note: error.message, attempts: 2, ids: ['kept'] },
    });
    expect(log.message).toBe(`save failed: Failed query: ${selectUser}\nparams: [redacted]`);
    expect(log.attributes).toMatchObject({
      attempts: 2,
      ids: ['kept'],
      error: { query: selectUser, params: '[redacted]', cause: { code: '23505', detail: 'Key (email)=([redacted])' } },
    });
    expect(JSON.stringify(log)).not.toContain(email);
    expect(JSON.stringify(log)).not.toContain(userId);
    expect(error.params).toEqual([userId, email]);
  });

  it('does not throw on an attribute that cannot be serialized', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(redactQueryValuesFromLog({ message: 'x', attributes: { circular } }).attributes).toEqual({
      circular: '[redacted]',
    });
  });
});
