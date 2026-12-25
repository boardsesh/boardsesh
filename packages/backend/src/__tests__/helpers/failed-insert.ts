import { DrizzleQueryError } from 'drizzle-orm/errors';
import postgres from 'postgres';
import { expect } from 'vite-plus/test';
import type { Logger } from 'winston';
import { capturingLogger } from './captured-log';

export const email = 'climber@example.com';
export const userId = '6f1d2c3b-0a4e-4b57-9c1d-2e3f4a5b6c7d';
export const insertUser = 'insert into "users" ("id", "email") values ($1, $2)';
export const logFormats = ['production', 'development'];

/** The driver's own class; its typings leave out that the constructor takes the server's fields. */
export const PostgresError = postgres.PostgresError as unknown as new (fields: Record<string, string>) => Error;

export function uniqueViolation(): Error {
  const failure = new PostgresError({
    severity_local: 'ERROR',
    severity: 'ERROR',
    code: '23505',
    message: 'duplicate key value violates unique constraint "users_email_unique"',
    detail: `Key (email)=(${email}) already exists.`,
    where: `unnamed portal parameter $2 = '${email}'`,
    table_name: 'users',
    constraint_name: 'users_email_unique',
  });
  // What postgres.js adds to the error of a query. Its `debug` option makes them
  // visible; the SQL stays hidden here because it must not take that to know them.
  return Object.defineProperties(failure, {
    query: { value: insertUser, enumerable: false },
    parameters: { value: [userId, email], enumerable: true },
    args: { value: [userId, email], enumerable: true },
  });
}

/** An error of `pg`, pg-boss's driver, with a wording that is on no list. */
export function unknownWording(name = email): Error {
  const message = `text search configuration "${name}" does not exist`;
  return Object.assign(new Error(message), { severity: 'ERROR', code: '42704' });
}

export function failedInsert(values: unknown[] = [userId, email], cause = uniqueViolation()): DrizzleQueryError {
  return new DrizzleQueryError(insertUser, values, cause);
}

/** With a field that throws when it is read. */
export function unreadable<TTarget extends object>(target: TTarget, field: string): TTarget {
  return Object.defineProperty(target, field, {
    enumerable: true,
    get() {
      throw new Error(email);
    },
  });
}

/** With more objects behind it than one line is read for. */
export function tooLarge<TTarget extends object>(target: TTarget): TTarget {
  return Object.assign(target, { items: Array.from({ length: 100_001 }, () => ({})) });
}

/** The one line a logger of this format prints. */
export function lineOf(nodeEnv: string, log: (logger: Logger) => void): string {
  const { lines, logger } = capturingLogger(nodeEnv);
  log(logger);
  expect(lines).toHaveLength(1);
  return lines[0];
}

export function expectNoValues(text: string): void {
  expect(text).not.toContain(email);
  expect(text).not.toContain('example.com');
  expect(text).not.toContain(userId);
}
