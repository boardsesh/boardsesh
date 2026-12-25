/**
 * Runs a query whose values are somebody's words. When it fails, drizzle writes every
 * value into the message, and the message goes to the log and the error tracker. This
 * keeps the statement and the reason, and leaves the values out.
 */
export async function withoutQueryValues<T>(query: PromiseLike<T>): Promise<T> {
  try {
    return await query;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Failed query:')) {
      const [statement] = error.message.split('\nparams:');
      error.stack = error.stack?.replace(error.message, () => statement);
      error.message = statement;
      Object.assign(error, { params: [] });
      // PostgreSQL can quote the whole row that it refused.
      if (error.cause instanceof Error && 'detail' in error.cause) {
        error.cause.detail = undefined;
      }
    }
    throw error;
  }
}
