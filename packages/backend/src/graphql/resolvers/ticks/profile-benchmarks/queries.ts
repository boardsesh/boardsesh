import { buildProfileBenchmarks, type BenchmarkPeriod } from '@boardsesh/profile-stats';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type {
  ProfileBenchmarks as ProfileBenchmarksResponse,
  QueryProfileBenchmarksArgs,
} from '@boardsesh/shared-schema/generated';
import { ProfileBenchmarksInputSchema } from '../../../../validation/schemas';
import { applyRateLimit, validateInput } from '../../shared/helpers';
import { loadBenchmarkLists } from './catalogue';
import { toProfileBenchmarksResponse } from './response';
import { readBenchmarkFits, selectBenchmarkSends } from './sends';

/**
 * Answers per minute for one signed-in reader, or one IP when anonymous. A
 * call reads the climber's sends on a board (capped at `BENCHMARK_SENDS_MAX`)
 * and matches them against cached lists. The Profile card, the detail screen
 * and its setup picker each ask once, so a climber flipping setups gets a new
 * answer every two seconds. Each alias in a request counts on its own.
 */
export const PROFILE_BENCHMARKS_RATE_LIMIT = 30;

function periodOf(input: { month?: string | null; year?: number | null }): BenchmarkPeriod | null {
  if (input.month) {
    return { kind: 'month', month: input.month };
  }
  return input.year ? { kind: 'year', year: input.year } : null;
}

export const profileBenchmarksQueries = {
  /**
   * Benchmark completion on the Profile (epic #8682): per grade, how many of a
   * board's benchmarks the climber has sent at one layout and angle, plus the
   * recap's "first sent this month" numbers. docs/data/benchmark-completion.md.
   *
   * Public like `profileSummary`, and private the same way: the sends are read
   * through the logbook's per-tick rules, so a private account shows a
   * stranger only what its owner made public (often nothing: no setup), never
   * an error.
   */
  profileBenchmarks: async (
    _: unknown,
    { userId, input }: QueryProfileBenchmarksArgs,
    ctx?: ConnectionContext,
  ): Promise<ProfileBenchmarksResponse> => {
    // A real request always carries a context; direct calls in tests pass none.
    if (ctx) {
      await applyRateLimit(ctx, PROFILE_BENCHMARKS_RATE_LIMIT, 'profileBenchmarks');
    }
    const validated = validateInput(ProfileBenchmarksInputSchema, input, 'input');
    const viewerUserId = ctx?.isAuthenticated ? (ctx.userId ?? null) : null;
    const scope = {
      boardType: validated.boardType ?? null,
      layoutId: validated.boardType ? (validated.layoutId ?? null) : null,
    };
    const setup = validated.setup ?? null;

    // The scope board's sends; every board's for every board, or for a setup on another board.
    const readBoard = setup && setup.boardType !== scope.boardType ? null : scope.boardType;
    const sends = userId.trim() === '' ? [] : await selectBenchmarkSends(userId, viewerUserId, readBoard);
    const lists = await loadBenchmarkLists([
      ...sends.map((send) => send.boardType),
      ...(setup ? [setup.boardType] : []),
    ]);
    const { fits, walls } = await readBenchmarkFits(sends, lists);

    const result = buildProfileBenchmarks({
      lists,
      sends,
      fits,
      scope,
      setup,
      period: periodOf(validated),
      timeZone: validated.timeZone,
    });
    // A named first send, unlike a completion count, is a logbook event.
    // Each setup has only its earliest tick per canonical climb and angle.
    if (result.period) {
      result.period.examples = result.period.examples.filter((example) =>
        sends.some(
          (send) =>
            send.showIndividual &&
            send.boardType === example.boardType &&
            send.climbUuid === example.climbUuid &&
            send.angle === example.angle &&
            send.climbedAt === example.climbedAt,
        ),
      );
    }
    return toProfileBenchmarksResponse(userId, result, lists, walls);
  },
};
