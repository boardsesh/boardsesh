/**
 * Hand-written comp snapshots for the dev preview route and the screen model
 * tests (`@boardsesh/kiosk/comp-fixtures`). Never imported by production code.
 */
export {
  COMP_SCREEN_FIXTURE_NAMES,
  buildCompScreenFixture,
  isCompScreenFixtureName,
  type CompScreenFixture,
  type CompScreenFixtureName,
} from './sandbox-states';
export {
  OPEN_A,
  OPEN_B,
  OPEN_C,
  SANDBOX_BOARD,
  SANDBOX_COMP_UUID,
  SANDBOX_NORMAL_CONTENT_CLIMB,
  SANDBOX_OPEN_BOARD_CLIMB,
  compDayTime,
  entrantUuid,
  fixtureUuid,
} from './sandbox-roster';
export { simulateFixtureCategory, type FixtureCategory, type FixtureRun } from './simulate';
