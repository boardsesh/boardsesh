/** A deploy can catch up while the app stays open, so what was learned expires. */
const REMEMBER_FOR_MS = 15 * 60_000;

/**
 * Remembers that the server doesn't know a field yet. GraphQL refuses a whole document over one unknown
 * field, so what asks for it has to go on without, and not ask again on every screen.
 */
export function createServerRefusal(field: RegExp) {
  let refusedAt: number | null = null;
  const remember = (now: number = Date.now()) => {
    refusedAt = now;
  };
  return {
    /** It was told in another way, such as by a refused input field. */
    remember,
    isRefused: (now: number = Date.now()): boolean => refusedAt !== null && now - refusedAt < REMEMBER_FOR_MS,
    /** Whether this error is that refusal. It is remembered then. */
    learn(error: unknown, now: number = Date.now()): boolean {
      const isRefusal = error instanceof Error && field.test(error.message);
      if (isRefusal) {
        remember(now);
      }
      return isRefusal;
    },
    /**
     * Whether the last word was a refusal, however long ago. An answer that came without the field is still on
     * screen then, and says nothing about it.
     */
    wasRefused: (): boolean => refusedAt !== null,
    /** It answered with the field. */
    forget() {
      refusedAt = null;
    },
  };
}

/** The server is from before videos named their log. Its lists work without that. */
export const logUuidRefusal = createServerRefusal(/Cannot query field \\?"logUuid\\?"/);

/** The server is from before a video named the links it stands in for. Those keep their cards then. */
export const linksElsewhereRefusal = createServerRefusal(/Cannot query field \\?"linksElsewhere\\?"/);

/**
 * The server is from before the size of a wall. Its videos then only say which board, and there are no sizes to pick.
 * Both fields came at once.
 */
export const wallSizeRefusal = createServerRefusal(/Cannot query field \\?"wallSizes?\\?"/);

/** The server is from before `climbVideoBoards` took a log. It goes by the newest log of the past week then. */
export const boardOfLogRefusal = createServerRefusal(/Unknown argument \\?"tickUuid\\?"/);

/** The server is from before `logExtras`, or before all of it. Rows of a logbook are then as they were. */
export const logExtrasRefusal = createServerRefusal(/Cannot query field \\?"(?:logExtras|logUuid|audience)\\?"/);
