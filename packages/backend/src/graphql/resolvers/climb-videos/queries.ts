import type { ConnectionContext } from '@boardsesh/shared-schema';
import { isTester } from './access';

export const climbVideoQueries = {
  climbVideoAccess: (_: unknown, _args: unknown, ctx: ConnectionContext) => {
    const canUse = isTester(ctx);
    return { canPost: canUse, canWatch: canUse };
  },
};
