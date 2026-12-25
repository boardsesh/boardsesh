import {
  BREAK,
  GraphQLError,
  TypeInfo,
  visit,
  visitWithTypeInfo,
  type DocumentNode,
  type GraphQLSchema,
} from 'graphql';
import type { ConnectionContext } from '@boardsesh/shared-schema';

// Third-party wall devices and the shipped ESP32 clients share the same keys.
// Restrict the app objects reachable from device operations as well: e.g.
// navigation needs the climb, not a list of everyone who has ticked it.
const fields = new Map<string, ReadonlySet<string>>([
  [
    'Query',
    new Set([
      'controllerBoards',
      'controllerGymManifest',
      'boardRecentClimbs',
      'boardRecentHistory',
      'boardPresenceClimbGrades',
      'sprayWall',
      'sprayWallRenderData',
    ]),
  ],
  ['Subscription', new Set(['boardNowPlaying', 'controllerEvents'])],
  ['Mutation', new Set(['navigateQueue', 'setClimbFromLedPositions', 'controllerHeartbeat', 'sendDeviceLogs'])],
  ['BoardConnectionChanged', new Set(['seq'])],
  ['BoardStatsUpdated', new Set(['seq'])],
  ['ClimbQueueItem', new Set(['uuid', 'climb'])],
  [
    'Climb',
    new Set([
      'uuid',
      'name',
      'difficulty',
      'frames',
      'angle',
      'mirrored',
      'boardType',
      'layoutId',
      'controllerRouteUuid',
    ]),
  ],
  [
    'SprayWall',
    new Set([
      'uuid',
      'board',
      'layoutId',
      'sizeId',
      'referenceWidth',
      'referenceHeight',
      'currentVersion',
      'holdCount',
      'viewerCanEdit',
      'renderSettings',
      'archivedAt',
    ]),
  ],
  [
    'UserBoard',
    new Set(['uuid', 'name', 'boardType', 'layoutId', 'sizeId', 'setIds', 'angle', 'hasLeds', 'litByWallDevice']),
  ],
]);

/**
 * Check the entire document before execution so a mixed operation never
 * performs a partial write. GraphQL resolves the real parent type through
 * fragments, and field.name is independent of aliases. Normal validation
 * (including cost, depth and fragment checks) still runs in graphql-ws.
 */
export function controllerOperationError(
  schema: GraphQLSchema,
  document: DocumentNode,
  ctx: ConnectionContext | undefined,
): GraphQLError | undefined {
  if (!ctx?.controllerId || !ctx.controllerOwnerUserId || !ctx.controllerApiKey || ctx.userId || ctx.isAuthenticated) {
    return new GraphQLError('Controller authentication required', { extensions: { code: 'UNAUTHENTICATED' } });
  }
  const types = new TypeInfo(schema);
  let denied = false;
  visit(
    document,
    visitWithTypeInfo(types, {
      Field(field) {
        const parent = types.getParentType();
        const name = field.name.value;
        const permitted = parent && fields.get(parent.name);
        if (!parent || (name !== '__typename' && permitted && !permitted.has(name))) {
          denied = true;
          return BREAK;
        }
      },
    }),
  );
  if (denied) {
    return new GraphQLError('Operation not available to controllers', { extensions: { code: 'FORBIDDEN' } });
  }
}
