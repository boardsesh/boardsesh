import { z } from 'zod';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type {
  LogbookArrival,
  LogbookImportAudience,
  LogbookImportOffer,
  LogbookImportOfferEvent,
  LogbookImportStatus,
} from '@boardsesh/shared-schema/generated';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';
import {
  getLogbookImportOffer,
  getLogbookImportOfferBeforeFirstBoard,
  recordLogbookImportOfferEvent,
} from '../../../services/logbook-import/offer';
import { getLogbookImports, markLogbookArrivalSeen } from '../../../services/logbook-import/status';
import { getLogbookArrival } from '../../../services/logbook-import/arrival';

/**
 * "Bring your logbook" (docs/product/logbook-import-onboarding.md). The app
 * asks these only while its `logbook-import-onboarding` flag is on, so the
 * reads are not gated again here: a server gate would also shut out a
 * tester's in-app override. The one thing the app does not start, the arrival
 * push, reads the flag itself (services/logbook-import/arrival-sweep.ts).
 */

const BoardTypeSchema = z.string().min(1).max(32);
const OfferEventSchema = z.enum(['SHOWN', 'STARTED', 'DECLINED']);

/** A launch asks once; a looping client must not turn it into a hot read. */
const OFFER_READ_RATE_LIMIT = 30;
const WRITE_RATE_LIMIT = 30;

export const logbookImportQueries = {
  logbookImportOffer: async (
    _: unknown,
    { activeBoardType }: { activeBoardType?: string | null },
    ctx: ConnectionContext,
  ): Promise<LogbookImportOffer | null> => {
    if (!ctx.isAuthenticated || !ctx.userId) {
      return null;
    }
    await applyRateLimit(ctx, OFFER_READ_RATE_LIMIT, 'logbookImportOffer');
    const boardType =
      activeBoardType == null ? null : validateInput(BoardTypeSchema, activeBoardType, 'activeBoardType');
    return getLogbookImportOffer(ctx.userId, boardType);
  },

  // Shares the offer read's limit: an app asks one or the other at a launch.
  logbookImportOfferBeforeFirstBoard: async (
    _: unknown,
    __: unknown,
    ctx: ConnectionContext,
  ): Promise<LogbookImportAudience | null> => {
    if (!ctx.isAuthenticated || !ctx.userId) {
      return null;
    }
    await applyRateLimit(ctx, OFFER_READ_RATE_LIMIT, 'logbookImportOffer');
    return getLogbookImportOfferBeforeFirstBoard(ctx.userId);
  },

  logbookImports: async (_: unknown, __: unknown, ctx: ConnectionContext): Promise<LogbookImportStatus[]> => {
    if (!ctx.isAuthenticated || !ctx.userId) {
      return [];
    }
    return getLogbookImports(ctx.userId);
  },

  logbookArrival: async (
    _: unknown,
    { boardType }: { boardType: string },
    ctx: ConnectionContext,
  ): Promise<LogbookArrival | null> => {
    if (!ctx.isAuthenticated || !ctx.userId) {
      return null;
    }
    return getLogbookArrival(ctx.userId, validateInput(BoardTypeSchema, boardType, 'boardType'));
  },
};

export const logbookImportMutations = {
  recordLogbookImportOffer: async (
    _: unknown,
    { event }: { event: LogbookImportOfferEvent },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, WRITE_RATE_LIMIT, 'recordLogbookImportOffer');
    await recordLogbookImportOfferEvent(ctx.userId!, validateInput(OfferEventSchema, event, 'event'));
    return true;
  },

  markLogbookArrivalSeen: async (
    _: unknown,
    { boardType }: { boardType: string },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, WRITE_RATE_LIMIT, 'markLogbookArrivalSeen');
    await markLogbookArrivalSeen(ctx.userId!, validateInput(BoardTypeSchema, boardType, 'boardType'));
    return true;
  },
};
