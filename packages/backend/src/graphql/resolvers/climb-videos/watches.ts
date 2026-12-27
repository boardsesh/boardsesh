import { z } from 'zod';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { isWatchingOn } from '../../../services/hosted-beta/switches';
import {
  clearWatches,
  keepsWatchDetail,
  keepsWatchHistory,
  saveWatches,
  setWatchHistory,
} from '../../../services/hosted-beta/watches';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';
import { ClimbVideoWatchesSchema, SentAtSchema } from './input';

const SAVES_A_MINUTE = 30;
const CHANGES_A_MINUTE = 10;

// Looking at the switch, turning it and clearing never depend on who may watch.
export const climbVideoWatchQueries = {
  videoWatchHistory: async (_: unknown, _args: unknown, ctx: ConnectionContext): Promise<boolean> => {
    requireAuthenticated(ctx);
    return keepsWatchHistory(ctx.userId!);
  },

  videoWatchDetail: async (_: unknown, _args: unknown, ctx: ConnectionContext): Promise<boolean> => {
    requireAuthenticated(ctx);
    return keepsWatchDetail(ctx.userId!);
  },
};

export const climbVideoWatchMutations = {
  // Always true, whatever became of it. The phone has nothing to do about it.
  saveClimbVideoWatches: async (
    _: unknown,
    args: { watches: unknown; sentAt: unknown },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, SAVES_A_MINUTE, 'climb-video-watches');
    const watches = validateInput(ClimbVideoWatchesSchema, args.watches, 'watches');
    const sentAt = validateInput(SentAtSchema, args.sentAt, 'sentAt');
    if (isWatchingOn()) {
      await saveWatches(ctx.userId!, watches, sentAt);
    }
    return true;
  },

  setVideoWatchHistory: async (_: unknown, args: { enabled: unknown }, ctx: ConnectionContext): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, CHANGES_A_MINUTE, 'climb-video-watch-history');
    const isOn = validateInput(z.boolean(), args.enabled, 'enabled');
    await setWatchHistory(ctx.userId!, isOn);
    return isOn;
  },

  clearClimbVideoWatches: async (_: unknown, _args: unknown, ctx: ConnectionContext): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, CHANGES_A_MINUTE, 'climb-video-watch-history');
    await clearWatches(ctx.userId!);
    return true;
  },
};
