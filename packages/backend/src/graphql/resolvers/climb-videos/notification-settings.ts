import type { ConnectionContext } from '@boardsesh/shared-schema';
import {
  changeVideoNotificationSettings,
  readVideoNotificationSettings,
} from '../../../services/hosted-beta/notification-settings';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';
import { VideoNotificationSettingsSchema } from './input';

// Neither depends on who may watch or comment: somebody can always switch these off.
export const climbVideoNotificationQueries = {
  climbVideoNotificationSettings: async (_: unknown, _args: unknown, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    return readVideoNotificationSettings(ctx.userId!);
  },
};

export const climbVideoNotificationMutations = {
  setClimbVideoNotificationSettings: async (_: unknown, args: { input: unknown }, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 30, 'climb-video-notification-settings');
    const change = validateInput(VideoNotificationSettingsSchema, args.input, 'input');
    return changeVideoNotificationSettings(ctx.userId!, change);
  },
};
